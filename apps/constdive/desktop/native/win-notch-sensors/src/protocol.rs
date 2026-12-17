use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum SensorEvent {
    Ready { version: u32 },
    Media(MediaPayload),
    LockKeys(LockKeysPayload),
    Power(PowerPayload),
    CallsPrivacy(CallsPrivacyPayload),
    Wifi(WifiPayload),
    Bluetooth(BluetoothPayload),
    Fullscreen { active: bool },
    System(SystemPayload),
    Controls(ControlsPayload),
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct MediaPayload {
    pub active: bool,
    pub playing: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub source_app: String,
    pub position_secs: f64,
    pub duration_secs: f64,
    pub can_next: bool,
    pub can_prev: bool,
    pub can_seek: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub artwork_data_url: Option<String>,
    pub track_changed: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct LockKeysPayload {
    pub caps_lock: bool,
    pub num_lock: bool,
    pub changed: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct PowerPayload {
    pub present: bool,
    pub percent: u8,
    pub charging: bool,
    pub ac_online: bool,
    pub energy_saver: bool,
    pub remaining_secs: Option<u32>,
    pub transition: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct CallsPrivacyPayload {
    pub mic_active: bool,
    pub cam_active: bool,
    pub mic_apps: Vec<String>,
    pub cam_apps: Vec<String>,
    pub call_active: bool,
    pub call_app: Option<String>,
    pub changed: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct WifiPayload {
    #[serde(default)]
    pub available: bool,
    pub connected: bool,
    pub ssid: Option<String>,
    pub signal_percent: Option<u8>,
    pub interface_name: Option<String>,
    pub transition: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BluetoothDeviceInfo {
    pub name: String,
    pub address: String,
    pub connected: bool,
    pub kind: String,
    pub battery_percent: Option<u8>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct BluetoothTransition {
    pub kind: String,
    pub device_name: String,
    pub battery_percent: Option<u8>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct BluetoothPayload {
    pub devices: Vec<BluetoothDeviceInfo>,
    pub transition: Option<BluetoothTransition>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SystemPayload {
    pub cpu_percent: f32,
    pub mem_used_mb: u64,
    pub mem_total_mb: u64,
    pub mem_percent: f32,
    pub disk_used_percent: f32,
    pub net_rx_kbps: f32,
    pub net_tx_kbps: f32,
    pub uptime_secs: u64,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AudioOutputDeviceInfo {
    pub id: String,
    pub name: String,
    pub is_default: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AppAudioSessionInfo {
    pub pid: u32,
    pub name: String,
    pub volume_percent: u8,
    pub muted: bool,
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ControlsPayload {
    pub volume_supported: bool,
    pub volume_percent: u8,
    pub muted: bool,
    pub mic_mute_supported: bool,
    pub mic_muted: bool,
    pub output_devices: Vec<AudioOutputDeviceInfo>,
    #[serde(default)]
    pub app_sessions: Vec<AppAudioSessionInfo>,
    pub brightness_supported: bool,
    pub brightness_percent: Option<u8>,
    pub wifi_available: bool,
    pub wifi_enabled: Option<bool>,
    pub bluetooth_available: bool,
    pub bluetooth_enabled: Option<bool>,
    pub keep_awake: bool,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum SensorCommand {
    Media {
        action: String,
        #[serde(default)]
        value: f64,
    },
    Control {
        action: String,
        #[serde(default)]
        value: Option<f64>,
        #[serde(default)]
        target: Option<String>,
    },
    SetSystemMonitor {
        enabled: bool,
    },
    RefreshAll,
    OpenOsSettings {
        target: String,
    },
    Quit,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_events_and_commands() {
        let ev = SensorEvent::Ready { version: 1 };
        let json = serde_json::to_string(&ev).expect("serialize");
        assert!(json.contains("\"type\":\"ready\""));
        let decoded: SensorEvent = serde_json::from_str(&json).expect("deserialize");
        assert_eq!(decoded, ev);

        let controls = SensorEvent::Controls(ControlsPayload {
            volume_supported: true,
            volume_percent: 64,
            muted: false,
            mic_mute_supported: true,
            mic_muted: false,
            output_devices: vec![AudioOutputDeviceInfo {
                id: "out-1".into(),
                name: "Speakers".into(),
                is_default: true,
            }],
            app_sessions: vec![AppAudioSessionInfo {
                pid: 4242,
                name: "Spotify".into(),
                volume_percent: 80,
                muted: false,
            }],
            brightness_supported: false,
            brightness_percent: None,
            wifi_available: false,
            wifi_enabled: None,
            bluetooth_available: false,
            bluetooth_enabled: None,
            keep_awake: true,
        });
        let cjson = serde_json::to_string(&controls).expect("serialize controls");
        assert!(cjson.contains("\"type\":\"controls\""));
        let cdecoded: SensorEvent = serde_json::from_str(&cjson).expect("deserialize controls");
        assert_eq!(cdecoded, controls);

        let cmd: SensorCommand =
            serde_json::from_str(r#"{"cmd":"media","action":"seek_fraction","value":0.42}"#)
                .expect("parse command");
        assert_eq!(
            cmd,
            SensorCommand::Media {
                action: "seek_fraction".into(),
                value: 0.42
            }
        );

        let ctrl_cmd: SensorCommand = serde_json::from_str(
            r#"{"cmd":"control","action":"set_audio_output","target":"out-1"}"#,
        )
        .expect("parse control command");
        assert_eq!(
            ctrl_cmd,
            SensorCommand::Control {
                action: "set_audio_output".into(),
                value: None,
                target: Some("out-1".into()),
            }
        );

        let quit: SensorCommand = serde_json::from_str(r#"{"cmd":"quit"}"#).expect("parse quit");
        assert_eq!(quit, SensorCommand::Quit);
    }
}
