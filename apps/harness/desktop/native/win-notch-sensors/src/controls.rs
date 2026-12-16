use std::sync::{Arc, mpsc};
use std::thread;

use crate::EventSink;
use crate::protocol::{AppAudioSessionInfo, AudioOutputDeviceInfo, ControlsPayload, SensorEvent};

#[derive(Clone, Debug)]
pub enum ControlsCmd {
    Apply {
        action: String,
        value: Option<f64>,
        target: Option<String>,
    },
    Poll {
        force: bool,
        include_radios: bool,
    },
    Quit,
}

pub struct ControlsHandle {
    tx: mpsc::Sender<ControlsCmd>,
    join: Option<thread::JoinHandle<()>>,
}

impl ControlsHandle {
    pub fn spawn(sink: Arc<EventSink>) -> Self {
        let (tx, rx) = mpsc::channel::<ControlsCmd>();
        let join = thread::Builder::new()
            .name("notch-controls-worker".into())
            .spawn(move || run_controls_worker(rx, sink))
            .ok();
        Self { tx, join }
    }

    #[cfg(test)]
    pub fn send(&self, cmd: ControlsCmd) {
        let _ = self.tx.send(cmd);
    }

    pub fn sender(&self) -> mpsc::Sender<ControlsCmd> {
        self.tx.clone()
    }

    pub fn shutdown(mut self) {
        let _ = self.tx.send(ControlsCmd::Quit);
        if let Some(handle) = self.join.take() {
            let _ = handle.join();
        }
    }
}

pub fn clamp_percent(value: f64) -> u8 {
    if !value.is_finite() {
        return 0;
    }
    value.clamp(0.0, 100.0).round() as u8
}

#[cfg(windows)]
fn run_controls_worker(rx: mpsc::Receiver<ControlsCmd>, sink: Arc<EventSink>) {
    use windows_impl::NativeControlsState;

    let mut state = NativeControlsState::new();
    let initial = state.snapshot(true);
    sink.emit(&SensorEvent::Controls(initial.clone()));
    let mut last_emitted = initial;

    while let Ok(cmd) = rx.recv() {
        match cmd {
            ControlsCmd::Quit => break,
            ControlsCmd::Poll {
                force,
                include_radios,
            } => {
                let next = state.snapshot(include_radios);
                if force || next != last_emitted {
                    last_emitted = next.clone();
                    sink.emit(&SensorEvent::Controls(next));
                }
            }
            ControlsCmd::Apply {
                action,
                value,
                target,
            } => {
                // Coalesce rapid slider drags queued in the channel so only the newest value runs.
                let latest_action = action;
                let mut latest_value = value;
                let mut latest_target = target;
                let mut deferred: Vec<ControlsCmd> = Vec::new();
                while let Ok(extra) = rx.try_recv() {
                    match extra {
                        ControlsCmd::Quit => return,
                        ControlsCmd::Apply {
                            action: next_act,
                            value: next_val,
                            target: next_tgt,
                        } if ((next_act == "set_volume" || next_act == "set_brightness")
                            && next_act == latest_action)
                            || (next_act == "set_app_volume"
                                && next_act == latest_action
                                && next_tgt == latest_target) =>
                        {
                            latest_value = next_val;
                            latest_target = next_tgt;
                        }
                        other => deferred.push(other),
                    }
                }

                let include_radios =
                    state.apply(&latest_action, latest_value, latest_target.as_deref());
                let next = state.snapshot(include_radios);
                if next != last_emitted || latest_action == "refresh_controls" {
                    last_emitted = next.clone();
                    sink.emit(&SensorEvent::Controls(next));
                }

                for pending in deferred {
                    match pending {
                        ControlsCmd::Quit => return,
                        ControlsCmd::Apply {
                            action: act,
                            value: val,
                            target: tgt,
                        } => {
                            let radios = state.apply(&act, val, tgt.as_deref());
                            let snap = state.snapshot(radios);
                            if snap != last_emitted {
                                last_emitted = snap.clone();
                                sink.emit(&SensorEvent::Controls(snap));
                            }
                        }
                        ControlsCmd::Poll {
                            force,
                            include_radios,
                        } => {
                            let snap = state.snapshot(include_radios);
                            if force || snap != last_emitted {
                                last_emitted = snap.clone();
                                sink.emit(&SensorEvent::Controls(snap));
                            }
                        }
                    }
                }
            }
        }
    }
}

#[cfg(not(windows))]
fn run_controls_worker(rx: mpsc::Receiver<ControlsCmd>, sink: Arc<EventSink>) {
    let mut last = ControlsPayload::default();
    sink.emit(&SensorEvent::Controls(last.clone()));
    while let Ok(cmd) = rx.recv() {
        match cmd {
            ControlsCmd::Quit => break,
            ControlsCmd::Poll { force: true, .. } => {
                sink.emit(&SensorEvent::Controls(last.clone()));
            }
            ControlsCmd::Apply { action, .. } if action == "refresh_controls" => {
                sink.emit(&SensorEvent::Controls(last.clone()));
            }
            _ => {
                let _ = &mut last;
            }
        }
    }
}

#[cfg(windows)]
mod windows_impl {
    use super::*;
    use crate::bluetooth::has_bluetooth_radio;
    use crate::wifi::has_wifi_interface;
    use std::collections::HashMap;
    use windows::Devices::Radios::{Radio, RadioKind, RadioState};
    use windows::Win32::Devices::Display::{
        DestroyPhysicalMonitors, GetMonitorBrightness, GetNumberOfPhysicalMonitorsFromHMONITOR,
        GetPhysicalMonitorsFromHMONITOR, PHYSICAL_MONITOR, SetMonitorBrightness,
    };
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Foundation::{CloseHandle, E_POINTER, POINT, S_OK};
    use windows::Win32::Graphics::Gdi::{MONITOR_DEFAULTTOPRIMARY, MonitorFromPoint};
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{
        AudioSessionStateActive, AudioSessionStateExpired, DEVICE_STATE_ACTIVE, ERole,
        IAudioSessionControl2, IAudioSessionEnumerator, IAudioSessionManager2, IMMDevice,
        IMMDeviceEnumerator, ISimpleAudioVolume, MMDeviceEnumerator, eCapture, eCommunications,
        eConsole, eMultimedia, eRender,
    };
    use windows::Win32::System::Com::{
        CLSCTX, CLSCTX_ALL, CLSCTX_INPROC_SERVER, CoCreateInstance, CoInitializeSecurity,
        CoSetProxyBlanket, CoTaskMemFree, EOAC_NONE, RPC_C_AUTHN_LEVEL_CALL,
        RPC_C_AUTHN_LEVEL_DEFAULT, RPC_C_IMP_LEVEL_IMPERSONATE, STGM_READ,
    };
    use windows::Win32::System::Power::{
        ES_CONTINUOUS, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED, SetThreadExecutionState,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
        QueryFullProcessImageNameW,
    };
    use windows::Win32::System::Variant::{VARIANT, VT_UI1};
    use windows::Win32::System::WinRT::{RO_INIT_MULTITHREADED, RoInitialize, RoUninitialize};
    use windows::Win32::System::Wmi::{
        IWbemClassObject, IWbemLocator, IWbemServices, WBEM_FLAG_FORWARD_ONLY,
        WBEM_FLAG_RETURN_IMMEDIATELY, WBEM_GENERIC_FLAG_TYPE, WBEM_INFINITE, WbemLocator,
    };
    use windows::core::{BSTR, GUID, HRESULT, IUnknown, Interface, PCWSTR, PWSTR, w};

    const RPC_C_AUTHN_WINNT: u32 = 10;
    const RPC_C_AUTHZ_NONE: u32 = 0;

    const CLSID_POLICY_CONFIG_CLIENT: GUID =
        GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);
    const IID_IPOLICY_CONFIG: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);

    #[derive(Clone, Copy, Debug, PartialEq, Eq)]
    enum BrightnessBackend {
        Dxva2,
        Wmi,
        Unsupported,
    }

    #[derive(Clone, Copy, Debug)]
    enum RadioTarget {
        Wifi,
        Bluetooth,
    }

    struct RoGuard {
        initialized: bool,
    }

    impl RoGuard {
        fn init_mta() -> Self {
            let initialized = unsafe { RoInitialize(RO_INIT_MULTITHREADED) }.is_ok();
            Self { initialized }
        }
    }

    impl Drop for RoGuard {
        fn drop(&mut self) {
            if self.initialized {
                unsafe { RoUninitialize() };
            }
        }
    }

    pub struct NativeControlsState {
        _ro: RoGuard,
        enumerator: Option<IMMDeviceEnumerator>,
        wmi_session: Option<WmiBrightnessSession>,
        brightness_backend: BrightnessBackend,
        cached_brightness: Option<u8>,
        wifi_available: bool,
        wifi_enabled: Option<bool>,
        bluetooth_available: bool,
        bluetooth_enabled: Option<bool>,
        keep_awake: bool,
    }

    impl NativeControlsState {
        pub fn new() -> Self {
            let _ro = RoGuard::init_mta();
            let enumerator =
                unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok();
            let mut wmi_session = None;
            let (brightness_backend, cached_brightness) = probe_brightness(&mut wmi_session);
            let (wifi_available, wifi_enabled, bluetooth_available, bluetooth_enabled) =
                query_radios_and_presence();

            Self {
                _ro,
                enumerator,
                wmi_session,
                brightness_backend,
                cached_brightness,
                wifi_available,
                wifi_enabled,
                bluetooth_available,
                bluetooth_enabled,
                keep_awake: false,
            }
        }

        pub fn snapshot(&mut self, refresh_radios: bool) -> ControlsPayload {
            if refresh_radios {
                let (w_avail, w_on, b_avail, b_on) = query_radios_and_presence();
                self.wifi_available = w_avail;
                self.wifi_enabled = w_on;
                self.bluetooth_available = b_avail;
                self.bluetooth_enabled = b_on;
                let (backend, level) = probe_brightness(&mut self.wmi_session);
                self.brightness_backend = backend;
                if level.is_some() {
                    self.cached_brightness = level;
                } else if backend == BrightnessBackend::Unsupported {
                    self.cached_brightness = None;
                }
            }

            let render_vol = self.read_render_volume();
            let capture_mute = self.read_capture_mute();
            let output_devices = self.list_output_devices();
            let app_sessions = self.list_app_sessions();

            ControlsPayload {
                volume_supported: render_vol.is_some(),
                volume_percent: render_vol.map(|(p, _)| p).unwrap_or(0),
                muted: render_vol.map(|(_, m)| m).unwrap_or(false),
                mic_mute_supported: capture_mute.is_some(),
                mic_muted: capture_mute.unwrap_or(false),
                output_devices,
                app_sessions,
                brightness_supported: self.cached_brightness.is_some(),
                brightness_percent: self.cached_brightness,
                wifi_available: self.wifi_available,
                wifi_enabled: self.wifi_enabled,
                bluetooth_available: self.bluetooth_available,
                bluetooth_enabled: self.bluetooth_enabled,
                keep_awake: self.keep_awake,
            }
        }

        /// Returns `true` if radios/hardware should be re-queried for the next snapshot.
        pub fn apply(&mut self, action: &str, value: Option<f64>, target: Option<&str>) -> bool {
            match action {
                "set_volume" => {
                    if let Some(val) = value {
                        self.set_master_volume(clamp_percent(val));
                    }
                    false
                }
                "toggle_mute" => {
                    self.toggle_master_mute();
                    false
                }
                "toggle_mic_mute" => {
                    self.toggle_mic_mute();
                    false
                }
                "set_audio_output" => {
                    if let Some(id) = target {
                        let trimmed = id.trim();
                        if !trimmed.is_empty() {
                            unsafe {
                                let _ = set_default_endpoint_via_policy_config(trimmed);
                            }
                        }
                    }
                    false
                }
                "set_app_volume" => {
                    if let (Some(pid_str), Some(val)) = (target, value)
                        && let Ok(pid) = pid_str.trim().parse::<u32>()
                    {
                        self.set_app_volume(pid, clamp_percent(val));
                    }
                    false
                }
                "toggle_app_mute" => {
                    if let Some(pid_str) = target
                        && let Ok(pid) = pid_str.trim().parse::<u32>()
                    {
                        self.toggle_app_mute(pid);
                    }
                    false
                }
                "set_brightness" => {
                    if let Some(val) = value {
                        let pct = clamp_percent(val);
                        if apply_brightness(
                            &mut self.brightness_backend,
                            &mut self.wmi_session,
                            (pct as f32) / 100.0,
                        ) {
                            self.cached_brightness = Some(pct);
                        }
                    }
                    false
                }
                "toggle_wifi" => {
                    let desired = self.wifi_enabled.map(|on| !on);
                    let (w_on, b_on) = toggle_radio(RadioTarget::Wifi, desired);
                    self.wifi_enabled = w_on;
                    self.bluetooth_enabled = b_on;
                    true
                }
                "toggle_bluetooth" => {
                    let desired = self.bluetooth_enabled.map(|on| !on);
                    let (w_on, b_on) = toggle_radio(RadioTarget::Bluetooth, desired);
                    self.wifi_enabled = w_on;
                    self.bluetooth_enabled = b_on;
                    true
                }
                "toggle_keep_awake" => {
                    let next = !self.keep_awake;
                    let flags = if next {
                        ES_CONTINUOUS | ES_DISPLAY_REQUIRED | ES_SYSTEM_REQUIRED
                    } else {
                        ES_CONTINUOUS
                    };
                    let prev = unsafe { SetThreadExecutionState(flags) };
                    if prev.0 != 0 {
                        self.keep_awake = next;
                    }
                    false
                }
                "refresh_controls" => true,
                _ => false,
            }
        }

        fn ensure_enumerator(&mut self) -> Option<&IMMDeviceEnumerator> {
            if self.enumerator.is_none() {
                self.enumerator =
                    unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok();
            }
            self.enumerator.as_ref()
        }

        fn read_render_volume(&mut self) -> Option<(u8, bool)> {
            let enumerator = self.ensure_enumerator()?;
            let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }.ok()?;
            let vol =
                unsafe { activate_endpoint::<IAudioEndpointVolume>(&device, CLSCTX_ALL) }.ok()?;
            let scalar = unsafe { vol.GetMasterVolumeLevelScalar() }.ok()?;
            let muted = unsafe { vol.GetMute() }.ok()?.as_bool();
            let pct = clamp_percent((scalar as f64) * 100.0);
            Some((pct, muted))
        }

        fn set_master_volume(&mut self, percent: u8) {
            let Some(enumerator) = self.ensure_enumerator() else {
                return;
            };
            let Ok(device) = (unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) })
            else {
                return;
            };
            let Ok(vol) =
                (unsafe { activate_endpoint::<IAudioEndpointVolume>(&device, CLSCTX_ALL) })
            else {
                return;
            };
            let scalar = (percent.min(100) as f32) / 100.0;
            if unsafe { vol.SetMasterVolumeLevelScalar(scalar, std::ptr::null()) }.is_ok()
                && percent > 0
                && let Ok(muted) = unsafe { vol.GetMute() }
                && muted.as_bool()
            {
                let _ = unsafe { vol.SetMute(false, std::ptr::null()) };
            }
        }

        fn toggle_master_mute(&mut self) {
            let Some(enumerator) = self.ensure_enumerator() else {
                return;
            };
            let Ok(device) = (unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) })
            else {
                return;
            };
            let Ok(vol) =
                (unsafe { activate_endpoint::<IAudioEndpointVolume>(&device, CLSCTX_ALL) })
            else {
                return;
            };
            if let Ok(muted) = unsafe { vol.GetMute() } {
                let _ = unsafe { vol.SetMute(!muted.as_bool(), std::ptr::null()) };
            }
        }

        fn read_capture_mute(&mut self) -> Option<bool> {
            let enumerator = self.ensure_enumerator()?;
            let device = unsafe { enumerator.GetDefaultAudioEndpoint(eCapture, eConsole) }.ok()?;
            // Only activate endpoint volume interface to read mute state; never open capture stream.
            let vol =
                unsafe { activate_endpoint::<IAudioEndpointVolume>(&device, CLSCTX_ALL) }.ok()?;
            let muted = unsafe { vol.GetMute() }.ok()?.as_bool();
            Some(muted)
        }

        fn toggle_mic_mute(&mut self) {
            let Some(enumerator) = self.ensure_enumerator() else {
                return;
            };
            let Ok(device) = (unsafe { enumerator.GetDefaultAudioEndpoint(eCapture, eConsole) })
            else {
                return;
            };
            let Ok(vol) =
                (unsafe { activate_endpoint::<IAudioEndpointVolume>(&device, CLSCTX_ALL) })
            else {
                return;
            };
            if let Ok(muted) = unsafe { vol.GetMute() } {
                let _ = unsafe { vol.SetMute(!muted.as_bool(), std::ptr::null()) };
            }
        }

        fn list_output_devices(&mut self) -> Vec<AudioOutputDeviceInfo> {
            let Some(enumerator) = self.ensure_enumerator() else {
                return Vec::new();
            };
            let default_id = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }
                .ok()
                .and_then(|dev| device_id(&dev));

            let Ok(collection) =
                (unsafe { enumerator.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE) })
            else {
                return Vec::new();
            };

            let count = unsafe { collection.GetCount() }.unwrap_or(0);
            let mut devices = Vec::with_capacity(count as usize);

            for i in 0..count {
                let Ok(device) = (unsafe { collection.Item(i) }) else {
                    continue;
                };
                let Some(id) = device_id(&device) else {
                    continue;
                };
                let name = device_friendly_name(&device).unwrap_or_else(|| "Audio Output".into());
                let is_default = default_id.as_deref() == Some(id.as_str());
                devices.push(AudioOutputDeviceInfo {
                    id,
                    name,
                    is_default,
                });
            }

            devices.sort_by(|a, b| {
                b.is_default
                    .cmp(&a.is_default)
                    .then_with(|| {
                        a.name
                            .to_ascii_lowercase()
                            .cmp(&b.name.to_ascii_lowercase())
                    })
                    .then_with(|| a.id.cmp(&b.id))
            });
            devices
        }

        fn default_render_session_enumerator(&mut self) -> Option<IAudioSessionEnumerator> {
            let enumerator = self.ensure_enumerator()?;
            let device = unsafe { enumerator.GetDefaultAudioEndpoint(eRender, eConsole) }.ok()?;
            let manager =
                unsafe { activate_endpoint::<IAudioSessionManager2>(&device, CLSCTX_ALL) }.ok()?;
            unsafe { manager.GetSessionEnumerator() }.ok()
        }

        fn list_app_sessions(&mut self) -> Vec<AppAudioSessionInfo> {
            let Some(session_enum) = self.default_render_session_enumerator() else {
                return Vec::new();
            };
            let count = unsafe { session_enum.GetCount() }.unwrap_or(0);
            let mut by_pid: HashMap<u32, (bool, AppAudioSessionInfo)> = HashMap::new();

            for i in 0..count {
                let Ok(ctrl) = (unsafe { session_enum.GetSession(i) }) else {
                    continue;
                };
                let state = unsafe { ctrl.GetState() }.ok();
                if state == Some(AudioSessionStateExpired) {
                    continue;
                }
                let is_active = state == Some(AudioSessionStateActive);

                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                if unsafe { ctrl2.IsSystemSoundsSession() } == S_OK {
                    continue;
                }
                let Ok(pid) = (unsafe { ctrl2.GetProcessId() }) else {
                    continue;
                };
                if pid == 0 {
                    continue;
                }
                let Ok(vol_iface) = ctrl.cast::<ISimpleAudioVolume>() else {
                    continue;
                };
                let scalar = unsafe { vol_iface.GetMasterVolume() }.unwrap_or(1.0);
                let volume_percent = clamp_percent((scalar as f64) * 100.0);
                let muted = unsafe { vol_iface.GetMute() }
                    .map(|b| b.as_bool())
                    .unwrap_or(false);

                let name = process_name_for_pid(pid)
                    .or_else(|| session_display_name(&ctrl2))
                    .unwrap_or_else(|| format!("App ({pid})"));

                match by_pid.get(&pid) {
                    Some((existing_active, _)) if *existing_active || !is_active => {}
                    _ => {
                        by_pid.insert(
                            pid,
                            (
                                is_active,
                                AppAudioSessionInfo {
                                    pid,
                                    name,
                                    volume_percent,
                                    muted,
                                },
                            ),
                        );
                    }
                }
            }

            let mut sessions: Vec<AppAudioSessionInfo> =
                by_pid.into_values().map(|(_, s)| s).collect();
            sessions.sort_by(|a, b| {
                a.name
                    .to_ascii_lowercase()
                    .cmp(&b.name.to_ascii_lowercase())
                    .then_with(|| a.pid.cmp(&b.pid))
            });
            sessions
        }

        fn set_app_volume(&mut self, pid: u32, percent: u8) {
            if pid == 0 {
                return;
            }
            let Some(session_enum) = self.default_render_session_enumerator() else {
                return;
            };
            let scalar = (percent.min(100) as f32) / 100.0;
            let count = unsafe { session_enum.GetCount() }.unwrap_or(0);

            for i in 0..count {
                let Ok(ctrl) = (unsafe { session_enum.GetSession(i) }) else {
                    continue;
                };
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                if unsafe { ctrl2.IsSystemSoundsSession() } == S_OK {
                    continue;
                }
                if unsafe { ctrl2.GetProcessId() }.ok() != Some(pid) {
                    continue;
                }
                let Ok(vol_iface) = ctrl.cast::<ISimpleAudioVolume>() else {
                    continue;
                };
                if unsafe { vol_iface.SetMasterVolume(scalar, std::ptr::null()) }.is_ok()
                    && percent > 0
                {
                    let _ = unsafe { vol_iface.SetMute(false, std::ptr::null()) };
                }
            }
        }

        fn toggle_app_mute(&mut self, pid: u32) {
            if pid == 0 {
                return;
            }
            let Some(session_enum) = self.default_render_session_enumerator() else {
                return;
            };
            let count = unsafe { session_enum.GetCount() }.unwrap_or(0);
            let mut matching: Vec<(bool, ISimpleAudioVolume)> = Vec::new();

            for i in 0..count {
                let Ok(ctrl) = (unsafe { session_enum.GetSession(i) }) else {
                    continue;
                };
                let state = unsafe { ctrl.GetState() }.ok();
                if state == Some(AudioSessionStateExpired) {
                    continue;
                }
                let is_active = state == Some(AudioSessionStateActive);
                let Ok(ctrl2) = ctrl.cast::<IAudioSessionControl2>() else {
                    continue;
                };
                if unsafe { ctrl2.IsSystemSoundsSession() } == S_OK {
                    continue;
                }
                if unsafe { ctrl2.GetProcessId() }.ok() != Some(pid) {
                    continue;
                }
                if let Ok(vol_iface) = ctrl.cast::<ISimpleAudioVolume>() {
                    matching.push((is_active, vol_iface));
                }
            }

            if matching.is_empty() {
                return;
            }
            let primary = matching
                .iter()
                .find(|(active, _)| *active)
                .unwrap_or(&matching[0]);
            let Ok(current_muted) = (unsafe { primary.1.GetMute() }) else {
                return;
            };
            let next_muted = !current_muted.as_bool();
            for (_, vol_iface) in &matching {
                let _ = unsafe { vol_iface.SetMute(next_muted, std::ptr::null()) };
            }
        }
    }

    fn process_name_for_pid(pid: u32) -> Option<String> {
        let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let query_ok = unsafe {
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
        }
        .is_ok();
        let _ = unsafe { CloseHandle(handle) };
        if !query_ok || len == 0 {
            return None;
        }
        let raw = String::from_utf16_lossy(&buf[..len as usize]);
        let cleaned = clean_process_name(&raw);
        (!cleaned.is_empty()).then_some(cleaned)
    }

    fn session_display_name(ctrl2: &IAudioSessionControl2) -> Option<String> {
        let pwstr = unsafe { ctrl2.GetDisplayName() }.ok()?;
        let raw = unsafe { pwstr.to_string() }.ok();
        unsafe { CoTaskMemFree(Some(pwstr.0 as *const _)) };
        let text = raw?;
        let trimmed = text.trim();
        if trimmed.is_empty() || trimmed.starts_with('@') {
            return None;
        }
        let cleaned = clean_process_name(trimmed);
        (!cleaned.is_empty()).then_some(cleaned)
    }

    fn clean_process_name(raw: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        let file_name = trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed);
        let stem = if file_name.len() > 4
            && file_name[file_name.len() - 4..].eq_ignore_ascii_case(".exe")
        {
            &file_name[..file_name.len() - 4]
        } else {
            file_name
        };
        let lower = stem.to_ascii_lowercase();
        let known = [
            ("spotify", "Spotify"),
            ("chrome", "Chrome"),
            ("msedge", "Edge"),
            ("firefox", "Firefox"),
            ("brave", "Brave"),
            ("discord", "Discord"),
            ("vlc", "VLC"),
            ("telegram", "Telegram"),
            ("whatsapp", "WhatsApp"),
            ("steam", "Steam"),
            ("applemusic", "Apple Music"),
            ("itunes", "iTunes"),
            ("foobar2000", "foobar2000"),
            ("electron", "Const Harness"),
        ];
        for (needle, label) in known {
            if lower.contains(needle) {
                return label.to_string();
            }
        }
        let mut chars = stem.chars();
        match chars.next() {
            None => String::new(),
            Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        }
    }

    impl Drop for NativeControlsState {
        fn drop(&mut self) {
            if self.keep_awake {
                unsafe {
                    let _ = SetThreadExecutionState(ES_CONTINUOUS);
                }
                self.keep_awake = false;
            }
            self.wmi_session = None;
            self.enumerator = None;
        }
    }

    unsafe fn activate_endpoint<T: Interface>(
        device: &IMMDevice,
        clsctx: CLSCTX,
    ) -> windows::core::Result<T> {
        type ActivateFn = unsafe extern "system" fn(
            *mut core::ffi::c_void,
            *const GUID,
            CLSCTX,
            *const core::ffi::c_void,
            *mut *mut core::ffi::c_void,
        ) -> HRESULT;

        let raw = device.as_raw();
        let vtbl = unsafe { *(raw as *const *const usize) };
        let activate: ActivateFn = unsafe { core::mem::transmute(*vtbl.add(3)) };

        let mut out = core::ptr::null_mut();
        let hr = unsafe { activate(raw, &T::IID, clsctx, core::ptr::null(), &mut out) };
        hr.ok()?;
        if out.is_null() {
            return Err(E_POINTER.into());
        }
        Ok(unsafe { T::from_raw(out) })
    }

    fn device_id(device: &IMMDevice) -> Option<String> {
        let pwstr = unsafe { device.GetId() }.ok()?;
        let result = unsafe { pwstr.to_string() }.ok();
        unsafe { CoTaskMemFree(Some(pwstr.0 as *const _)) };
        result
    }

    fn device_friendly_name(device: &IMMDevice) -> Option<String> {
        let store = unsafe { device.OpenPropertyStore(STGM_READ) }.ok()?;
        let value = unsafe { store.GetValue(&PKEY_Device_FriendlyName) }.ok()?;
        let text = value.to_string();
        let trimmed = text.trim();
        (!trimmed.is_empty()).then(|| trimmed.to_string())
    }

    unsafe fn set_default_endpoint_via_policy_config(device_id: &str) -> bool {
        type SetDefaultEndpointFn =
            unsafe extern "system" fn(*mut core::ffi::c_void, PCWSTR, ERole) -> HRESULT;

        let Ok(unk): windows::core::Result<IUnknown> =
            (unsafe { CoCreateInstance(&CLSID_POLICY_CONFIG_CLIENT, None, CLSCTX_ALL) })
        else {
            return false;
        };

        let mut raw_policy = core::ptr::null_mut();
        if unsafe { unk.query(&IID_IPOLICY_CONFIG, &mut raw_policy) }.is_err()
            || raw_policy.is_null()
        {
            return false;
        }

        let policy = unsafe { IUnknown::from_raw(raw_policy) };
        let vtbl = unsafe { *(policy.as_raw() as *const *const usize) };
        if vtbl.is_null() {
            return false;
        }
        let fn_addr = unsafe { *vtbl.add(13) };
        if fn_addr == 0 {
            return false;
        }
        let set_default: SetDefaultEndpointFn = unsafe { core::mem::transmute(fn_addr) };

        let wide: Vec<u16> = device_id.encode_utf16().chain(std::iter::once(0)).collect();
        let pwstr = PCWSTR(wide.as_ptr());

        let mut any_ok = false;
        for role in [eConsole, eMultimedia, eCommunications] {
            if unsafe { set_default(policy.as_raw(), pwstr, role) }.is_ok() {
                any_ok = true;
            }
        }
        any_ok
    }

    // -----------------------------------------------------------------------
    // Brightness (DXVA2 DDC/CI + COM WMI root\wmi)
    // -----------------------------------------------------------------------

    fn probe_brightness(
        wmi_session: &mut Option<WmiBrightnessSession>,
    ) -> (BrightnessBackend, Option<u8>) {
        if let Some(pct) = dxva2_get_brightness() {
            return (BrightnessBackend::Dxva2, Some(pct));
        }
        if wmi_session.is_none() {
            *wmi_session = WmiBrightnessSession::connect();
        }
        if let Some(session) = wmi_session.as_mut()
            && let Some(pct) = session.get_brightness()
        {
            session.warm_method_cache();
            return (BrightnessBackend::Wmi, Some(pct));
        }
        (BrightnessBackend::Unsupported, None)
    }

    fn apply_brightness(
        backend: &mut BrightnessBackend,
        wmi_session: &mut Option<WmiBrightnessSession>,
        level: f32,
    ) -> bool {
        let clamped = level.clamp(0.0, 1.0);
        match *backend {
            BrightnessBackend::Dxva2 => {
                if dxva2_set_brightness(clamped) {
                    return true;
                }
                if wmi_set_with_session(wmi_session, clamped) {
                    *backend = BrightnessBackend::Wmi;
                    return true;
                }
                false
            }
            BrightnessBackend::Wmi => wmi_set_with_session(wmi_session, clamped),
            BrightnessBackend::Unsupported => {
                if dxva2_set_brightness(clamped) {
                    *backend = BrightnessBackend::Dxva2;
                    true
                } else if wmi_set_with_session(wmi_session, clamped) {
                    *backend = BrightnessBackend::Wmi;
                    true
                } else {
                    false
                }
            }
        }
    }

    fn wmi_set_with_session(wmi_session: &mut Option<WmiBrightnessSession>, level: f32) -> bool {
        if wmi_session.is_none() {
            *wmi_session = WmiBrightnessSession::connect();
        }
        let Some(session) = wmi_session.as_mut() else {
            return false;
        };
        if session.set_brightness(level) {
            return true;
        }
        *wmi_session = WmiBrightnessSession::connect();
        wmi_session
            .as_mut()
            .is_some_and(|fresh| fresh.set_brightness(level))
    }

    struct PhysicalMonitorsGuard {
        monitors: Vec<PHYSICAL_MONITOR>,
    }

    impl PhysicalMonitorsGuard {
        fn from_primary() -> Option<Self> {
            let hmon = unsafe { MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY) };
            if hmon.0.is_null() {
                return None;
            }
            let mut count = 0u32;
            if unsafe { GetNumberOfPhysicalMonitorsFromHMONITOR(hmon, &mut count) }.is_err()
                || count == 0
            {
                return None;
            }
            let mut monitors = vec![PHYSICAL_MONITOR::default(); count as usize];
            if unsafe { GetPhysicalMonitorsFromHMONITOR(hmon, &mut monitors) }.is_err() {
                return None;
            }
            Some(Self { monitors })
        }
    }

    impl Drop for PhysicalMonitorsGuard {
        fn drop(&mut self) {
            if !self.monitors.is_empty() {
                let _ = unsafe { DestroyPhysicalMonitors(&self.monitors) };
            }
        }
    }

    fn dxva2_get_brightness() -> Option<u8> {
        let guard = PhysicalMonitorsGuard::from_primary()?;
        for mon in &guard.monitors {
            let mut min_b = 0u32;
            let mut cur_b = 0u32;
            let mut max_b = 0u32;
            let ok = unsafe {
                GetMonitorBrightness(mon.hPhysicalMonitor, &mut min_b, &mut cur_b, &mut max_b)
            };
            if ok != 0 && max_b > min_b {
                let frac = (cur_b.saturating_sub(min_b)) as f64 / (max_b - min_b) as f64;
                return Some(clamp_percent(frac * 100.0));
            }
        }
        None
    }

    fn dxva2_set_brightness(level: f32) -> bool {
        let Some(guard) = PhysicalMonitorsGuard::from_primary() else {
            return false;
        };
        let mut any_ok = false;
        for mon in &guard.monitors {
            let mut min_b = 0u32;
            let mut cur_b = 0u32;
            let mut max_b = 0u32;
            let ok = unsafe {
                GetMonitorBrightness(mon.hPhysicalMonitor, &mut min_b, &mut cur_b, &mut max_b)
            };
            if ok != 0 && max_b > min_b {
                let target =
                    min_b + (level.clamp(0.0, 1.0) * (max_b - min_b) as f32).round() as u32;
                if unsafe { SetMonitorBrightness(mon.hPhysicalMonitor, target) } != 0 {
                    any_ok = true;
                }
            }
        }
        any_ok
    }

    struct WmiBrightnessSession {
        services: IWbemServices,
        method_relpath: Option<BSTR>,
        in_sig: Option<IWbemClassObject>,
    }

    fn set_wmi_proxy_blanket<P>(proxy: P) -> windows::core::Result<()>
    where
        P: windows::core::Param<windows::core::IUnknown>,
    {
        unsafe {
            CoSetProxyBlanket(
                proxy,
                RPC_C_AUTHN_WINNT,
                RPC_C_AUTHZ_NONE,
                PCWSTR::null(),
                RPC_C_AUTHN_LEVEL_CALL,
                RPC_C_IMP_LEVEL_IMPERSONATE,
                None,
                EOAC_NONE,
            )
        }
    }

    impl WmiBrightnessSession {
        fn connect() -> Option<Self> {
            let _ = unsafe {
                CoInitializeSecurity(
                    None,
                    -1,
                    None,
                    None,
                    RPC_C_AUTHN_LEVEL_DEFAULT,
                    RPC_C_IMP_LEVEL_IMPERSONATE,
                    None,
                    EOAC_NONE,
                    None,
                )
            };

            let locator: IWbemLocator =
                unsafe { CoCreateInstance(&WbemLocator, None, CLSCTX_INPROC_SERVER) }.ok()?;
            let namespace = BSTR::from(r"root\wmi");
            let empty = BSTR::new();
            let services = unsafe {
                locator.ConnectServer(&namespace, &empty, &empty, &empty, 0, &empty, None)
            }
            .ok()?;
            set_wmi_proxy_blanket(&services).ok()?;

            Some(Self {
                services,
                method_relpath: None,
                in_sig: None,
            })
        }

        fn get_brightness(&self) -> Option<u8> {
            let wql = BSTR::from("WQL");
            let query = BSTR::from("SELECT CurrentBrightness FROM WmiMonitorBrightness");
            let enumerator = unsafe {
                self.services.ExecQuery(
                    &wql,
                    &query,
                    WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                    None,
                )
            }
            .ok()?;
            let _ = set_wmi_proxy_blanket(&enumerator);

            let mut objects: [Option<IWbemClassObject>; 1] = [None];
            let mut returned = 0u32;
            let hr = unsafe { enumerator.Next(WBEM_INFINITE, &mut objects, &mut returned) };
            if hr.is_err() || returned == 0 {
                return None;
            }
            let obj = objects[0].as_ref()?;
            let mut var = VARIANT::default();
            unsafe { obj.Get(w!("CurrentBrightness"), 0, &mut var, None, None) }.ok()?;
            variant_to_brightness_u8(&var)
        }

        fn warm_method_cache(&mut self) {
            let _ = self.ensure_method_cached();
        }

        fn ensure_method_cached(&mut self) -> Option<(&BSTR, &IWbemClassObject)> {
            if self.method_relpath.is_none() {
                self.method_relpath = query_brightness_method_relpath(&self.services);
            }
            if self.in_sig.is_none() {
                self.in_sig = query_brightness_method_in_sig(&self.services);
            }
            Some((self.method_relpath.as_ref()?, self.in_sig.as_ref()?))
        }

        fn set_brightness(&mut self, level: f32) -> bool {
            let Some((relpath, in_sig)) = self.ensure_method_cached() else {
                return false;
            };
            let relpath = relpath.clone();
            let in_sig = in_sig.clone();

            let pct = (level.clamp(0.0, 1.0) * 100.0).round() as u8;
            let Ok(in_params) = (unsafe { in_sig.SpawnInstance(0) }) else {
                return false;
            };

            let v_brightness = VARIANT::from(pct);
            let v_timeout = VARIANT::from(1i32);

            if unsafe { in_params.Put(w!("Brightness"), 0, &v_brightness, 0) }.is_err()
                || unsafe { in_params.Put(w!("Timeout"), 0, &v_timeout, 0) }.is_err()
            {
                return false;
            }

            let method = BSTR::from("WmiSetBrightness");
            let ok = unsafe {
                self.services.ExecMethod(
                    &relpath,
                    &method,
                    WBEM_GENERIC_FLAG_TYPE(0),
                    None,
                    &in_params,
                    None,
                    None,
                )
            }
            .is_ok();

            if !ok {
                self.method_relpath = None;
                self.in_sig = None;
            }
            ok
        }
    }

    fn variant_to_brightness_u8(var: &VARIANT) -> Option<u8> {
        if var.vt() == VT_UI1 {
            let val = unsafe { var.Anonymous.Anonymous.Anonymous.bVal };
            return Some(val.min(100));
        }
        if let Ok(val) = u32::try_from(var) {
            return Some(val.min(100) as u8);
        }
        if let Ok(val) = i32::try_from(var) {
            return Some(val.clamp(0, 100) as u8);
        }
        None
    }

    fn query_brightness_method_relpath(services: &IWbemServices) -> Option<BSTR> {
        let wql = BSTR::from("WQL");
        let query = BSTR::from("SELECT InstanceName FROM WmiMonitorBrightnessMethods");
        let enumerator = unsafe {
            services.ExecQuery(
                &wql,
                &query,
                WBEM_FLAG_FORWARD_ONLY | WBEM_FLAG_RETURN_IMMEDIATELY,
                None,
            )
        }
        .ok()?;
        let _ = set_wmi_proxy_blanket(&enumerator);

        let mut objects: [Option<IWbemClassObject>; 1] = [None];
        let mut returned = 0u32;
        let hr = unsafe { enumerator.Next(WBEM_INFINITE, &mut objects, &mut returned) };
        if hr.is_err() || returned == 0 {
            return None;
        }
        let obj = objects[0].as_ref()?;

        let mut rel_var = VARIANT::default();
        if unsafe { obj.Get(w!("__RELPATH"), 0, &mut rel_var, None, None) }.is_ok()
            && let Ok(relpath) = BSTR::try_from(&rel_var)
            && !relpath.is_empty()
        {
            return Some(relpath);
        }

        let mut name_var = VARIANT::default();
        unsafe { obj.Get(w!("InstanceName"), 0, &mut name_var, None, None) }.ok()?;
        let instance_name = BSTR::try_from(&name_var).ok()?.to_string();
        if instance_name.is_empty() {
            return None;
        }
        let escaped = instance_name.replace('\\', r"\\").replace('\'', r"\'");
        Some(BSTR::from(format!(
            "WmiMonitorBrightnessMethods.InstanceName='{escaped}'"
        )))
    }

    fn query_brightness_method_in_sig(services: &IWbemServices) -> Option<IWbemClassObject> {
        let class_name = BSTR::from("WmiMonitorBrightnessMethods");
        let mut class_obj: Option<IWbemClassObject> = None;
        unsafe {
            services.GetObject(
                &class_name,
                WBEM_GENERIC_FLAG_TYPE(0),
                None,
                Some(&mut class_obj),
                None,
            )
        }
        .ok()?;

        let class_obj = class_obj?;
        let mut in_sig: Option<IWbemClassObject> = None;
        unsafe {
            class_obj.GetMethod(w!("WmiSetBrightness"), 0, &mut in_sig, std::ptr::null_mut())
        }
        .ok()?;
        in_sig
    }

    // -----------------------------------------------------------------------
    // WinRT Radios (Wi-Fi & Bluetooth)
    // -----------------------------------------------------------------------

    fn query_radios() -> (Option<bool>, Option<bool>) {
        let _ = Radio::RequestAccessAsync().and_then(|op| op.get());
        let Ok(radios) = Radio::GetRadiosAsync().and_then(|op| op.get()) else {
            return (None, None);
        };

        let mut wifi: Option<bool> = None;
        let mut bluetooth: Option<bool> = None;

        let count = radios.Size().unwrap_or(0);
        for i in 0..count {
            let Ok(radio) = radios.GetAt(i) else {
                continue;
            };
            let Ok(kind) = radio.Kind() else {
                continue;
            };
            let Ok(state) = radio.State() else {
                continue;
            };
            let is_on = state == RadioState::On;
            if kind == RadioKind::WiFi {
                wifi = Some(wifi.unwrap_or(false) || is_on);
            } else if kind == RadioKind::Bluetooth {
                bluetooth = Some(bluetooth.unwrap_or(false) || is_on);
            }
        }

        (wifi, bluetooth)
    }

    fn query_radios_and_presence() -> (bool, Option<bool>, bool, Option<bool>) {
        let (wifi_enabled, bt_enabled) = query_radios();
        let wifi_available = wifi_enabled.is_some() || has_wifi_interface();
        let bluetooth_available = bt_enabled.is_some() || has_bluetooth_radio();
        (
            wifi_available,
            wifi_enabled,
            bluetooth_available,
            bt_enabled,
        )
    }

    fn toggle_radio(
        target_kind: RadioTarget,
        desired_on: Option<bool>,
    ) -> (Option<bool>, Option<bool>) {
        let _ = Radio::RequestAccessAsync().and_then(|op| op.get());
        let Ok(radios) = Radio::GetRadiosAsync().and_then(|op| op.get()) else {
            return (None, None);
        };

        let winrt_kind = match target_kind {
            RadioTarget::Wifi => RadioKind::WiFi,
            RadioTarget::Bluetooth => RadioKind::Bluetooth,
        };

        let count = radios.Size().unwrap_or(0);
        for i in 0..count {
            let Ok(radio) = radios.GetAt(i) else {
                continue;
            };
            if radio.Kind().ok() != Some(winrt_kind) {
                continue;
            }
            let currently_on = radio.State().ok() == Some(RadioState::On);
            let next_on = desired_on.unwrap_or(!currently_on);
            let target_state = if next_on {
                RadioState::On
            } else {
                RadioState::Off
            };
            let _ = radio.SetStateAsync(target_state).and_then(|op| op.get());
        }

        query_radios()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clamps_percentages_safely() {
        assert_eq!(clamp_percent(-12.0), 0);
        assert_eq!(clamp_percent(49.6), 50);
        assert_eq!(clamp_percent(140.0), 100);
        assert_eq!(clamp_percent(f64::NAN), 0);
        assert_eq!(clamp_percent(f64::INFINITY), 0);
    }

    #[test]
    fn controls_worker_initializes_and_stops_cleanly() {
        let sink = Arc::new(EventSink::new());
        let handle = ControlsHandle::spawn(sink);
        handle.send(ControlsCmd::Poll {
            force: true,
            include_radios: true,
        });
        handle.shutdown();
    }
}
