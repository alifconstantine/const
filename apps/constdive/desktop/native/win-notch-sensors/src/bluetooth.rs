use std::collections::{HashMap, HashSet};

use crate::protocol::{BluetoothDeviceInfo, BluetoothPayload, BluetoothTransition};

const LOW_BT_BATTERY_THRESHOLD: u8 = 20;

pub struct BluetoothWatcher {
    last_devices: Vec<BluetoothDeviceInfo>,
    low_notified: HashSet<String>,
    seeded: bool,
}

impl Default for BluetoothWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl BluetoothWatcher {
    pub fn new() -> Self {
        Self {
            last_devices: Vec::new(),
            low_notified: HashSet::new(),
            seeded: false,
        }
    }

    pub fn poll(&mut self, force: bool) -> Option<BluetoothPayload> {
        let devices = read_bluetooth_devices();
        let transition = if self.seeded {
            detect_bluetooth_transition(&self.last_devices, &devices, &mut self.low_notified)
        } else {
            self.seeded = true;
            for dev in &devices {
                if dev.connected
                    && let Some(pct) = dev.battery_percent
                    && pct <= LOW_BT_BATTERY_THRESHOLD
                {
                    self.low_notified.insert(dev.address.clone());
                }
            }
            None
        };

        let changed = devices != self.last_devices || transition.is_some();
        self.last_devices = devices.clone();
        if force || changed {
            Some(BluetoothPayload {
                devices,
                transition,
            })
        } else {
            None
        }
    }
}

pub fn detect_bluetooth_transition(
    prev: &[BluetoothDeviceInfo],
    curr: &[BluetoothDeviceInfo],
    low_notified: &mut HashSet<String>,
) -> Option<BluetoothTransition> {
    let prev_map: HashMap<&str, &BluetoothDeviceInfo> =
        prev.iter().map(|d| (d.address.as_str(), d)).collect();

    for dev in curr {
        let was_connected = prev_map
            .get(dev.address.as_str())
            .is_some_and(|p| p.connected);
        if dev.connected && !was_connected {
            if let Some(pct) = dev.battery_percent
                && pct <= LOW_BT_BATTERY_THRESHOLD
            {
                low_notified.insert(dev.address.clone());
            }
            return Some(BluetoothTransition {
                kind: "connected".into(),
                device_name: dev.name.clone(),
                battery_percent: dev.battery_percent,
            });
        }
    }

    for dev in curr {
        if let Some(pct) = dev.battery_percent {
            if pct > LOW_BT_BATTERY_THRESHOLD + 2 {
                low_notified.remove(&dev.address);
            } else if dev.connected
                && pct <= LOW_BT_BATTERY_THRESHOLD
                && !low_notified.contains(&dev.address)
            {
                low_notified.insert(dev.address.clone());
                return Some(BluetoothTransition {
                    kind: "low_battery".into(),
                    device_name: dev.name.clone(),
                    battery_percent: Some(pct),
                });
            }
        }
    }

    let curr_map: HashMap<&str, &BluetoothDeviceInfo> =
        curr.iter().map(|d| (d.address.as_str(), d)).collect();
    for p in prev {
        if p.connected
            && !curr_map
                .get(p.address.as_str())
                .is_some_and(|c| c.connected)
        {
            return Some(BluetoothTransition {
                kind: "disconnected".into(),
                device_name: p.name.clone(),
                battery_percent: p.battery_percent,
            });
        }
    }

    None
}

pub fn classify_bluetooth_device(cod: u32) -> &'static str {
    let major = (cod >> 8) & 0x1F;
    match major {
        0x04 => "Audio",
        0x02 => "Phone",
        0x05 => {
            let subtype = (cod >> 6) & 0x03;
            match subtype {
                0b01 | 0b11 => "Keyboard",
                0b10 => "Mouse",
                _ => "Peripheral",
            }
        }
        _ => "Device",
    }
}

pub fn format_bluetooth_address(addr: u64) -> String {
    format!(
        "{:02X}:{:02X}:{:02X}:{:02X}:{:02X}:{:02X}",
        (addr >> 40) & 0xFF,
        (addr >> 32) & 0xFF,
        (addr >> 24) & 0xFF,
        (addr >> 16) & 0xFF,
        (addr >> 8) & 0xFF,
        addr & 0xFF,
    )
}

#[cfg(windows)]
fn read_bluetooth_devices() -> Vec<BluetoothDeviceInfo> {
    use windows::Win32::Devices::Bluetooth::{
        BLUETOOTH_DEVICE_INFO, BLUETOOTH_DEVICE_SEARCH_PARAMS, BluetoothFindDeviceClose,
        BluetoothFindFirstDevice, BluetoothFindNextDevice, HBLUETOOTH_DEVICE_FIND,
    };
    use windows::Win32::Foundation::HANDLE;
    use windows::core::BOOL;

    struct FindGuard(HBLUETOOTH_DEVICE_FIND);
    impl Drop for FindGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = BluetoothFindDeviceClose(self.0);
                }
            }
        }
    }

    let battery_map = query_pnp_bluetooth_batteries();

    let params = BLUETOOTH_DEVICE_SEARCH_PARAMS {
        dwSize: std::mem::size_of::<BLUETOOTH_DEVICE_SEARCH_PARAMS>() as u32,
        fReturnAuthenticated: BOOL(1),
        fReturnRemembered: BOOL(1),
        fReturnUnknown: BOOL(0),
        fReturnConnected: BOOL(1),
        fIssueInquiry: BOOL(0),
        cTimeoutMultiplier: 0,
        hRadio: HANDLE::default(),
    };

    let mut info: BLUETOOTH_DEVICE_INFO = unsafe { std::mem::zeroed() };
    info.dwSize = std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32;

    let Ok(find_handle) = (unsafe { BluetoothFindFirstDevice(&params, &mut info) }) else {
        return Vec::new();
    };
    let _guard = FindGuard(find_handle);

    let mut by_addr: HashMap<String, BluetoothDeviceInfo> = HashMap::new();
    loop {
        let raw_addr = unsafe { info.Address.Anonymous.ullLong };
        let address = format_bluetooth_address(raw_addr);
        let hex_addr = format!("{raw_addr:012X}");
        let raw_name = utf16_nul(&info.szName).trim().to_string();
        let name = if raw_name.is_empty() {
            address.clone()
        } else {
            raw_name
        };
        let connected = info.fConnected.as_bool();
        let kind = classify_bluetooth_device(info.ulClassofDevice).to_string();
        let battery_percent = battery_map
            .by_hex_addr
            .get(&hex_addr)
            .copied()
            .or_else(|| battery_map.by_name.get(&name.to_lowercase()).copied());

        by_addr
            .entry(address.clone())
            .and_modify(|existing| {
                existing.connected |= connected;
                if existing.battery_percent.is_none() {
                    existing.battery_percent = battery_percent;
                }
            })
            .or_insert(BluetoothDeviceInfo {
                name,
                address,
                connected,
                kind,
                battery_percent,
            });

        info = unsafe { std::mem::zeroed() };
        info.dwSize = std::mem::size_of::<BLUETOOTH_DEVICE_INFO>() as u32;
        if unsafe { BluetoothFindNextDevice(find_handle, &mut info) }.is_err() {
            break;
        }
    }

    let mut devices: Vec<BluetoothDeviceInfo> = by_addr.into_values().collect();
    devices.sort_by(|a, b| {
        b.connected
            .cmp(&a.connected)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    devices
}

#[cfg(windows)]
#[derive(Default)]
struct PnpBatteryMap {
    by_hex_addr: HashMap<String, u8>,
    by_name: HashMap<String, u8>,
}

#[cfg(windows)]
fn query_pnp_bluetooth_batteries() -> PnpBatteryMap {
    use windows::Win32::Devices::DeviceAndDriverInstallation::{
        DIGCF_ALLCLASSES, DIGCF_PRESENT, HDEVINFO, SP_DEVINFO_DATA, SetupDiDestroyDeviceInfoList,
        SetupDiEnumDeviceInfo, SetupDiGetClassDevsW, SetupDiGetDevicePropertyW,
    };
    use windows::Win32::Devices::Properties::{
        DEVPROP_TYPE_BYTE, DEVPROP_TYPE_STRING, DEVPROP_TYPE_UINT32, DEVPROPTYPE,
    };
    use windows::Win32::Foundation::DEVPROPKEY;
    use windows::core::{GUID, PCWSTR, w};

    // DEVPKEY_Bluetooth_Battery: {104EA319-6EE2-4701-BD47-8DDBF425BBE5}, pid 2
    const DEVPKEY_BT_BATTERY: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0x104EA319_6EE2_4701_BD47_8DDBF425BBE5),
        pid: 2,
    };
    // DEVPKEY_Bluetooth_DeviceAddress: {2BD67D8B-8BEB-48D5-87E0-6CDA3428040A}, pid 1
    const DEVPKEY_BT_DEVICE_ADDR: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0x2BD67D8B_8BEB_48D5_87E0_6CDA3428040A),
        pid: 1,
    };
    // DEVPKEY_Device_FriendlyName: {A45C254E-DF1C-4EFD-8020-67D146A850E0}, pid 14
    const DEVPKEY_FRIENDLY_NAME: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0xA45C254E_DF1C_4EFD_8020_67D146A850E0),
        pid: 14,
    };
    // DEVPKEY_NAME: {B725F130-47EF-101A-A5F1-02608C9EEBAC}, pid 10
    const DEVPKEY_NAME_PROP: DEVPROPKEY = DEVPROPKEY {
        fmtid: GUID::from_u128(0xB725F130_47EF_101A_A5F1_02608C9EEBAC),
        pid: 10,
    };

    struct DevInfoGuard(HDEVINFO);
    impl Drop for DevInfoGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = SetupDiDestroyDeviceInfoList(self.0);
                }
            }
        }
    }

    fn read_prop_byte(hdev: HDEVINFO, dev: &SP_DEVINFO_DATA, key: &DEVPROPKEY) -> Option<u8> {
        let mut prop_type = DEVPROPTYPE::default();
        let mut buf = [0u8; 4];
        let mut req_size = 0u32;
        let ok = unsafe {
            SetupDiGetDevicePropertyW(
                hdev,
                dev,
                key,
                &mut prop_type,
                Some(&mut buf),
                Some(&mut req_size),
                0,
            )
        };
        if ok.is_err() {
            return None;
        }
        if prop_type == DEVPROP_TYPE_BYTE && req_size >= 1 {
            Some(buf[0].min(100))
        } else if prop_type == DEVPROP_TYPE_UINT32 && req_size >= 4 {
            let v = u32::from_le_bytes(buf);
            Some((v.min(100)) as u8)
        } else {
            None
        }
    }

    fn read_prop_string(hdev: HDEVINFO, dev: &SP_DEVINFO_DATA, key: &DEVPROPKEY) -> Option<String> {
        let mut prop_type = DEVPROPTYPE::default();
        let mut buf = [0u8; 512];
        let mut req_size = 0u32;
        let ok = unsafe {
            SetupDiGetDevicePropertyW(
                hdev,
                dev,
                key,
                &mut prop_type,
                Some(&mut buf),
                Some(&mut req_size),
                0,
            )
        };
        if ok.is_err() || prop_type != DEVPROP_TYPE_STRING {
            return None;
        }
        let u16_len = (req_size as usize / 2).min(buf.len() / 2);
        let wide: Vec<u16> = buf[..u16_len * 2]
            .as_chunks::<2>()
            .0
            .iter()
            .map(|c| u16::from_le_bytes(*c))
            .collect();
        let text = utf16_nul(&wide).trim().to_string();
        if text.is_empty() { None } else { Some(text) }
    }

    let mut map = PnpBatteryMap::default();
    let enumerators: &[PCWSTR] = &[w!("BTHENUM"), w!("BTHLE"), w!("BTHLEDEVICE")];

    for &enumerator in enumerators {
        let Ok(hdev) = (unsafe {
            SetupDiGetClassDevsW(None, enumerator, None, DIGCF_ALLCLASSES | DIGCF_PRESENT)
        }) else {
            continue;
        };
        if hdev.is_invalid() {
            continue;
        }
        let _guard = DevInfoGuard(hdev);

        let mut index = 0u32;
        loop {
            let mut dev = SP_DEVINFO_DATA {
                cbSize: std::mem::size_of::<SP_DEVINFO_DATA>() as u32,
                ..Default::default()
            };
            if unsafe { SetupDiEnumDeviceInfo(hdev, index, &mut dev) }.is_err() {
                break;
            }
            index += 1;

            let Some(battery) = read_prop_byte(hdev, &dev, &DEVPKEY_BT_BATTERY) else {
                continue;
            };

            if let Some(addr) = read_prop_string(hdev, &dev, &DEVPKEY_BT_DEVICE_ADDR) {
                let hex: String = addr
                    .chars()
                    .filter(|c| c.is_ascii_hexdigit())
                    .collect::<String>()
                    .to_uppercase();
                if hex.len() == 12 {
                    map.by_hex_addr.insert(hex, battery);
                }
            }

            if let Some(name) = read_prop_string(hdev, &dev, &DEVPKEY_FRIENDLY_NAME)
                .or_else(|| read_prop_string(hdev, &dev, &DEVPKEY_NAME_PROP))
            {
                map.by_name.insert(name.to_lowercase(), battery);
            }
        }
    }

    map
}

#[cfg(windows)]
fn utf16_nul(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

#[cfg(not(windows))]
fn read_bluetooth_devices() -> Vec<BluetoothDeviceInfo> {
    Vec::new()
}

#[cfg(windows)]
pub fn open_bluetooth_settings() {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{PCWSTR, w};
    unsafe {
        let _ = ShellExecuteW(
            None,
            w!("open"),
            w!("ms-settings:bluetooth"),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
    }
}

#[cfg(not(windows))]
pub fn open_bluetooth_settings() {}

#[cfg(windows)]
pub fn has_bluetooth_radio() -> bool {
    use windows::Win32::Devices::Bluetooth::{
        BLUETOOTH_FIND_RADIO_PARAMS, BluetoothFindFirstRadio, BluetoothFindRadioClose,
    };
    use windows::Win32::Foundation::{CloseHandle, HANDLE};

    let params = BLUETOOTH_FIND_RADIO_PARAMS {
        dwSize: std::mem::size_of::<BLUETOOTH_FIND_RADIO_PARAMS>() as u32,
    };
    let mut radio = HANDLE::default();
    let Ok(find) = (unsafe { BluetoothFindFirstRadio(&params, &mut radio) }) else {
        return false;
    };
    if !radio.is_invalid() {
        unsafe {
            let _ = CloseHandle(radio);
        }
    }
    unsafe {
        let _ = BluetoothFindRadioClose(find);
    }
    true
}

#[cfg(not(windows))]
pub fn has_bluetooth_radio() -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_and_detects_bluetooth_transitions() {
        assert_eq!(classify_bluetooth_device(0x24_0404), "Audio");
        assert_eq!(classify_bluetooth_device(0x00_0540), "Keyboard");
        assert_eq!(classify_bluetooth_device(0x00_0580), "Mouse");
        assert_eq!(
            format_bluetooth_address(0xAABB_CCDD_EEFF),
            "AA:BB:CC:DD:EE:FF"
        );

        let dev_off = BluetoothDeviceInfo {
            name: "AirPods Pro".into(),
            address: "AA:BB:CC:DD:EE:FF".into(),
            connected: false,
            kind: "Audio".into(),
            battery_percent: None,
        };
        let dev_on = BluetoothDeviceInfo {
            connected: true,
            battery_percent: Some(85),
            ..dev_off.clone()
        };
        let mut low = HashSet::new();
        let tr = detect_bluetooth_transition(
            std::slice::from_ref(&dev_off),
            std::slice::from_ref(&dev_on),
            &mut low,
        )
        .expect("connected transition");
        assert_eq!(tr.kind, "connected");
        assert_eq!(tr.battery_percent, Some(85));

        let dev_low = BluetoothDeviceInfo {
            battery_percent: Some(15),
            ..dev_on.clone()
        };
        let tr_low = detect_bluetooth_transition(&[dev_on], &[dev_low], &mut low)
            .expect("low battery transition");
        assert_eq!(tr_low.kind, "low_battery");
        assert_eq!(tr_low.battery_percent, Some(15));
    }
}
