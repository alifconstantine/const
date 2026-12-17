use std::time::Instant;

use crate::protocol::SystemPayload;

#[derive(Clone, Copy, Debug, Default)]
struct CpuTimes {
    idle: u64,
    kernel: u64,
    user: u64,
}

#[derive(Clone, Copy, Debug)]
struct NetSample {
    rx_bytes: u64,
    tx_bytes: u64,
    at: Instant,
}

pub struct SystemSampler {
    prev_cpu: Option<CpuTimes>,
    prev_net: Option<NetSample>,
}

impl Default for SystemSampler {
    fn default() -> Self {
        Self::new()
    }
}

impl SystemSampler {
    pub fn new() -> Self {
        Self {
            prev_cpu: read_cpu_times(),
            prev_net: None,
        }
    }

    pub fn sample(&mut self) -> SystemPayload {
        let cpu_percent = match (self.prev_cpu, read_cpu_times()) {
            (Some(prev), Some(curr)) => {
                self.prev_cpu = Some(curr);
                compute_cpu_percent(prev, curr)
            }
            (None, Some(curr)) => {
                self.prev_cpu = Some(curr);
                0.0
            }
            (_, None) => 0.0,
        };

        let (mem_used_mb, mem_total_mb, mem_percent) = read_memory_stats();
        let disk_used_percent = read_disk_used_percent();
        let (net_rx_kbps, net_tx_kbps) = self.sample_network_kbps();
        let uptime_secs = read_uptime_secs();

        SystemPayload {
            cpu_percent,
            mem_used_mb,
            mem_total_mb,
            mem_percent,
            disk_used_percent,
            net_rx_kbps,
            net_tx_kbps,
            uptime_secs,
        }
    }

    fn sample_network_kbps(&mut self) -> (f32, f32) {
        let now = Instant::now();
        let Some((rx, tx)) = read_network_totals() else {
            return (0.0, 0.0);
        };
        let out = match self.prev_net {
            Some(prev) => {
                let dt = now.saturating_duration_since(prev.at).as_secs_f64();
                if dt <= 0.05 {
                    (0.0, 0.0)
                } else {
                    (
                        (rx.saturating_sub(prev.rx_bytes) as f64 / 1024.0 / dt) as f32,
                        (tx.saturating_sub(prev.tx_bytes) as f64 / 1024.0 / dt) as f32,
                    )
                }
            }
            None => (0.0, 0.0),
        };
        self.prev_net = Some(NetSample {
            rx_bytes: rx,
            tx_bytes: tx,
            at: now,
        });
        out
    }
}

fn compute_cpu_percent(prev: CpuTimes, curr: CpuTimes) -> f32 {
    let idle = curr.idle.saturating_sub(prev.idle);
    let kernel = curr.kernel.saturating_sub(prev.kernel);
    let user = curr.user.saturating_sub(prev.user);
    let total = kernel.saturating_add(user);
    if total == 0 {
        return 0.0;
    }
    let busy = total.saturating_sub(idle);
    ((busy as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
}

#[cfg(windows)]
fn read_cpu_times() -> Option<CpuTimes> {
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::System::Threading::GetSystemTimes;

    fn ft_to_u64(ft: FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }

    let (mut idle, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    if unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)) }.is_err() {
        return None;
    }
    Some(CpuTimes {
        idle: ft_to_u64(idle),
        kernel: ft_to_u64(kernel),
        user: ft_to_u64(user),
    })
}

#[cfg(windows)]
fn read_memory_stats() -> (u64, u64, f32) {
    use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

    let mut ms = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    if unsafe { GlobalMemoryStatusEx(&mut ms) }.is_err() || ms.ullTotalPhys == 0 {
        return (0, 0, 0.0);
    }
    let total_mb = ms.ullTotalPhys / (1024 * 1024);
    let avail_mb = ms.ullAvailPhys / (1024 * 1024);
    let used_mb = total_mb.saturating_sub(avail_mb);
    let pct = ((used_mb as f64 / total_mb.max(1) as f64) * 100.0) as f32;
    (used_mb, total_mb, pct.clamp(0.0, 100.0))
}

#[cfg(windows)]
fn read_disk_used_percent() -> f32 {
    use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    use windows::core::w;

    let mut avail = 0u64;
    let mut total = 0u64;
    let mut free = 0u64;
    if unsafe {
        GetDiskFreeSpaceExW(
            w!("C:\\"),
            Some(&mut avail),
            Some(&mut total),
            Some(&mut free),
        )
    }
    .is_err()
        || total == 0
    {
        return 0.0;
    }
    let used = total.saturating_sub(free);
    ((used as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
}

#[cfg(windows)]
fn read_network_totals() -> Option<(u64, u64)> {
    use windows::Win32::Foundation::NO_ERROR;
    use windows::Win32::NetworkManagement::IpHelper::{
        FreeMibTable, GetIfTable2, IF_TYPE_SOFTWARE_LOOPBACK, MIB_IF_TABLE2,
    };
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;

    const FILTER_INTERFACE_MASK: u8 = 0x02;

    let mut table_ptr: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    if unsafe { GetIfTable2(&mut table_ptr) } != NO_ERROR || table_ptr.is_null() {
        return None;
    }

    struct MibGuard(*mut MIB_IF_TABLE2);
    impl Drop for MibGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    FreeMibTable(self.0.cast());
                }
            }
        }
    }
    let _guard = MibGuard(table_ptr);

    let count = unsafe { (*table_ptr).NumEntries } as usize;
    let rows = unsafe { std::slice::from_raw_parts((*table_ptr).Table.as_ptr(), count) };

    let mut rx = 0u64;
    let mut tx = 0u64;
    for row in rows {
        if row.Type == IF_TYPE_SOFTWARE_LOOPBACK || row.OperStatus != IfOperStatusUp {
            continue;
        }
        let flags = row.InterfaceAndOperStatusFlags._bitfield;
        if (flags & FILTER_INTERFACE_MASK) != 0 {
            continue;
        }
        rx = rx.saturating_add(row.InOctets);
        tx = tx.saturating_add(row.OutOctets);
    }

    Some((rx, tx))
}

#[cfg(windows)]
fn read_uptime_secs() -> u64 {
    use windows::Win32::System::SystemInformation::GetTickCount64;
    unsafe { GetTickCount64() / 1000 }
}

#[cfg(not(windows))]
fn read_cpu_times() -> Option<CpuTimes> {
    None
}
#[cfg(not(windows))]
fn read_memory_stats() -> (u64, u64, f32) {
    (0, 0, 0.0)
}
#[cfg(not(windows))]
fn read_disk_used_percent() -> f32 {
    0.0
}
#[cfg(not(windows))]
fn read_network_totals() -> Option<(u64, u64)> {
    None
}
#[cfg(not(windows))]
fn read_uptime_secs() -> u64 {
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn computes_cpu_percent_accurately() {
        let a = CpuTimes {
            idle: 100,
            kernel: 200,
            user: 100,
        };
        let b = CpuTimes {
            idle: 150,
            kernel: 250,
            user: 150,
        };
        // total = 50 + 50 = 100, idle = 50 => 50%
        let pct = compute_cpu_percent(a, b);
        assert!((pct - 50.0).abs() < 0.1);
    }
}
