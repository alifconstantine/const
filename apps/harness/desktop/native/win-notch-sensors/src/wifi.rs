use crate::protocol::WifiPayload;

pub struct WifiWatcher {
    last: WifiPayload,
    seeded: bool,
}

impl Default for WifiWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl WifiWatcher {
    pub fn new() -> Self {
        let initial = read_wifi_state();
        Self {
            last: initial,
            seeded: true,
        }
    }

    pub fn poll(&mut self, force: bool) -> Option<WifiPayload> {
        let mut current = read_wifi_state();
        let transition = if self.seeded {
            detect_wifi_transition(&self.last, &current)
        } else {
            self.seeded = true;
            None
        };
        current.transition = transition.map(str::to_string);

        let changed = current.available != self.last.available
            || current.connected != self.last.connected
            || current.ssid != self.last.ssid
            || current.signal_percent != self.last.signal_percent
            || current.transition.is_some();

        self.last = WifiPayload {
            transition: None,
            ..current.clone()
        };

        if force || changed {
            Some(current)
        } else {
            None
        }
    }
}

pub fn detect_wifi_transition(prev: &WifiPayload, curr: &WifiPayload) -> Option<&'static str> {
    if !prev.connected && curr.connected {
        Some("connected")
    } else if prev.connected && !curr.connected {
        Some("disconnected")
    } else if prev.connected && curr.connected && prev.ssid != curr.ssid && curr.ssid.is_some() {
        Some("connected")
    } else {
        None
    }
}

#[cfg(windows)]
fn read_wifi_state() -> WifiPayload {
    use std::ffi::c_void;
    use windows::Win32::Foundation::{ERROR_SUCCESS, HANDLE};
    use windows::Win32::NetworkManagement::WiFi::{
        WLAN_AVAILABLE_NETWORK_CONNECTED, WLAN_AVAILABLE_NETWORK_LIST, WLAN_INTERFACE_INFO_LIST,
        WlanCloseHandle, WlanEnumInterfaces, WlanFreeMemory, WlanGetAvailableNetworkList,
        WlanOpenHandle, wlan_interface_state_connected,
    };

    struct WlanHandle(HANDLE);
    impl Drop for WlanHandle {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = WlanCloseHandle(self.0, None);
                }
            }
        }
    }
    struct WlanMem<T>(*mut T);
    impl<T> Drop for WlanMem<T> {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    WlanFreeMemory(self.0 as *const c_void);
                }
            }
        }
    }

    let mut negotiated = 0u32;
    let mut handle = HANDLE::default();
    if unsafe { WlanOpenHandle(2, None, &mut negotiated, &mut handle) } != ERROR_SUCCESS.0
        || handle.is_invalid()
    {
        return WifiPayload::default();
    }
    let handle = WlanHandle(handle);

    let mut ifaces_ptr: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
    if unsafe { WlanEnumInterfaces(handle.0, None, &mut ifaces_ptr) } != ERROR_SUCCESS.0
        || ifaces_ptr.is_null()
    {
        return WifiPayload::default();
    }
    let ifaces = WlanMem(ifaces_ptr);
    let iface_count = unsafe { (*ifaces.0).dwNumberOfItems } as usize;
    let available = iface_count > 0;
    let iface_base = unsafe { (*ifaces.0).InterfaceInfo.as_ptr() };

    for i in 0..iface_count {
        let iface = unsafe { &*iface_base.add(i) };
        if iface.isState != wlan_interface_state_connected {
            continue;
        }
        let iface_name = utf16_nul(&iface.strInterfaceDescription);

        let mut net_ptr: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
        if unsafe {
            WlanGetAvailableNetworkList(handle.0, &iface.InterfaceGuid, 0, None, &mut net_ptr)
        } != ERROR_SUCCESS.0
            || net_ptr.is_null()
        {
            continue;
        }
        let net_list = WlanMem(net_ptr);
        let net_count = unsafe { (*net_list.0).dwNumberOfItems } as usize;
        let net_base = unsafe { (*net_list.0).Network.as_ptr() };

        for j in 0..net_count {
            let net = unsafe { &*net_base.add(j) };
            if (net.dwFlags & WLAN_AVAILABLE_NETWORK_CONNECTED) == 0 {
                continue;
            }
            let ssid_len = (net.dot11Ssid.uSSIDLength as usize).min(net.dot11Ssid.ucSSID.len());
            let ssid = String::from_utf8_lossy(&net.dot11Ssid.ucSSID[..ssid_len])
                .trim()
                .to_string();
            return WifiPayload {
                available,
                connected: true,
                ssid: if ssid.is_empty() { None } else { Some(ssid) },
                signal_percent: Some(net.wlanSignalQuality.min(100) as u8),
                interface_name: if iface_name.is_empty() {
                    None
                } else {
                    Some(iface_name)
                },
                transition: None,
            };
        }
    }

    WifiPayload {
        available,
        ..WifiPayload::default()
    }
}

#[cfg(windows)]
pub fn has_wifi_interface() -> bool {
    read_wifi_state().available
}

#[cfg(not(windows))]
pub fn has_wifi_interface() -> bool {
    false
}

#[cfg(windows)]
fn utf16_nul(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len]).trim().to_string()
}

#[cfg(not(windows))]
fn read_wifi_state() -> WifiPayload {
    WifiPayload::default()
}

#[cfg(windows)]
pub fn open_wifi_settings() {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{PCWSTR, w};
    unsafe {
        let _ = ShellExecuteW(
            None,
            w!("open"),
            w!("ms-settings:network-wifi"),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
    }
}

#[cfg(not(windows))]
pub fn open_wifi_settings() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_wifi_connect_and_disconnect_transitions() {
        let off = WifiPayload::default();
        let on = WifiPayload {
            available: true,
            connected: true,
            ssid: Some("ConstLab".into()),
            signal_percent: Some(88),
            interface_name: None,
            transition: None,
        };
        assert_eq!(detect_wifi_transition(&off, &on), Some("connected"));
        assert_eq!(detect_wifi_transition(&on, &on), None);
        assert_eq!(detect_wifi_transition(&on, &off), Some("disconnected"));
    }
}
