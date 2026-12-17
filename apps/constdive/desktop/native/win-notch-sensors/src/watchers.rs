use crate::protocol::{CallsPrivacyPayload, LockKeysPayload};

const CALL_APP_KEYWORDS: &[(&str, &str)] = &[
    ("teams", "Microsoft Teams"),
    ("ms-teams", "Microsoft Teams"),
    ("zoom", "Zoom"),
    ("discord", "Discord"),
    ("slack", "Slack"),
    ("webex", "Webex"),
    ("whatsapp", "WhatsApp"),
    ("telegram", "Telegram"),
    ("skype", "Skype"),
    ("meet", "Google Meet"),
    ("facetime", "FaceTime"),
    ("loom", "Loom"),
    ("obs64", "OBS Studio"),
];

pub struct LockKeysWatcher {
    caps_lock: bool,
    num_lock: bool,
}

impl Default for LockKeysWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl LockKeysWatcher {
    pub fn new() -> Self {
        Self {
            caps_lock: is_caps_toggled(),
            num_lock: is_num_toggled(),
        }
    }

    pub fn current(&self) -> LockKeysPayload {
        LockKeysPayload {
            caps_lock: self.caps_lock,
            num_lock: self.num_lock,
            changed: None,
        }
    }

    pub fn poll(&mut self) -> Option<LockKeysPayload> {
        let caps = is_caps_toggled();
        let num = is_num_toggled();
        if let Some(payload) = compute_lock_transition(self.caps_lock, self.num_lock, caps, num) {
            self.caps_lock = caps;
            self.num_lock = num;
            Some(payload)
        } else {
            None
        }
    }
}

pub fn compute_lock_transition(
    prev_caps: bool,
    prev_num: bool,
    cur_caps: bool,
    cur_num: bool,
) -> Option<LockKeysPayload> {
    if cur_caps != prev_caps {
        Some(LockKeysPayload {
            caps_lock: cur_caps,
            num_lock: cur_num,
            changed: Some("caps".into()),
        })
    } else if cur_num != prev_num {
        Some(LockKeysPayload {
            caps_lock: cur_caps,
            num_lock: cur_num,
            changed: Some("num".into()),
        })
    } else {
        None
    }
}

#[cfg(windows)]
fn is_caps_toggled() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CAPITAL};
    (unsafe { GetKeyState(VK_CAPITAL.0 as i32) } & 1) != 0
}

#[cfg(windows)]
fn is_num_toggled() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_NUMLOCK};
    (unsafe { GetKeyState(VK_NUMLOCK.0 as i32) } & 1) != 0
}

#[cfg(not(windows))]
fn is_caps_toggled() -> bool {
    false
}

#[cfg(not(windows))]
fn is_num_toggled() -> bool {
    false
}

pub struct CallsPrivacyWatcher {
    last: CallsPrivacyPayload,
}

impl Default for CallsPrivacyWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl CallsPrivacyWatcher {
    pub fn new() -> Self {
        Self {
            last: CallsPrivacyPayload::default(),
        }
    }

    pub fn poll(&mut self, force: bool) -> Option<CallsPrivacyPayload> {
        let (mic_apps, cam_apps) = read_active_consent_apps();
        let next = build_calls_privacy_payload(mic_apps, cam_apps, false);
        let changed = next.mic_active != self.last.mic_active
            || next.cam_active != self.last.cam_active
            || next.mic_apps != self.last.mic_apps
            || next.cam_apps != self.last.cam_apps
            || next.call_active != self.last.call_active
            || next.call_app != self.last.call_app;
        self.last = next.clone();

        if force || changed {
            Some(CallsPrivacyPayload { changed, ..next })
        } else {
            None
        }
    }
}

pub fn build_calls_privacy_payload(
    mic_apps: Vec<String>,
    cam_apps: Vec<String>,
    changed: bool,
) -> CallsPrivacyPayload {
    let mic_active = !mic_apps.is_empty();
    let cam_active = !cam_apps.is_empty();
    let call_app = detect_call_app(&mic_apps, &cam_apps);
    let call_active = call_app.is_some();

    CallsPrivacyPayload {
        mic_active,
        cam_active,
        mic_apps,
        cam_apps,
        call_active,
        call_app,
        changed,
    }
}

pub fn detect_call_app(mic_apps: &[String], cam_apps: &[String]) -> Option<String> {
    for app in cam_apps.iter().chain(mic_apps.iter()) {
        let lower = app.to_ascii_lowercase();
        for (needle, label) in CALL_APP_KEYWORDS {
            if lower.contains(needle) {
                return Some((*label).to_string());
            }
        }
    }
    if !mic_apps.is_empty() && !cam_apps.is_empty() {
        return cam_apps
            .first()
            .cloned()
            .or_else(|| mic_apps.first().cloned());
    }
    None
}

pub fn clean_consent_app_name(raw: &str) -> String {
    let replaced = raw.replace('#', "\\");
    let leaf = replaced
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(&replaced)
        .trim();
    let no_ext = leaf.strip_suffix(".exe").unwrap_or(leaf);
    let base = no_ext.split('_').next().unwrap_or(no_ext).trim();
    if base.is_empty() {
        raw.to_string()
    } else {
        base.to_string()
    }
}

#[cfg(windows)]
fn read_active_consent_apps() -> (Vec<String>, Vec<String>) {
    use windows::core::{PCWSTR, w};

    const MIC_KEY: PCWSTR = w!(
        r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone"
    );
    const CAM_KEY: PCWSTR = w!(
        r"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\webcam"
    );

    (
        find_active_consent_apps(MIC_KEY),
        find_active_consent_apps(CAM_KEY),
    )
}

#[cfg(not(windows))]
fn read_active_consent_apps() -> (Vec<String>, Vec<String>) {
    (Vec::new(), Vec::new())
}

#[cfg(windows)]
fn find_active_consent_apps(root_path: windows::core::PCWSTR) -> Vec<String> {
    use windows::Win32::Foundation::ERROR_NO_MORE_ITEMS;
    use windows::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, RRF_RT_REG_QWORD,
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW,
    };
    use windows::core::{PCWSTR, PWSTR, w};

    struct RegGuard(HKEY);
    impl Drop for RegGuard {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                unsafe {
                    let _ = RegCloseKey(self.0);
                }
            }
        }
    }

    fn open_read(parent: HKEY, sub: PCWSTR) -> Option<RegGuard> {
        let mut hkey = HKEY::default();
        let st = unsafe {
            RegOpenKeyExW(
                parent,
                sub,
                Some(0),
                KEY_ENUMERATE_SUB_KEYS | KEY_QUERY_VALUE,
                &mut hkey,
            )
        };
        if st.is_ok() {
            Some(RegGuard(hkey))
        } else {
            None
        }
    }

    fn read_qword(hkey: HKEY, name: PCWSTR) -> Option<u64> {
        let mut val: u64 = 0;
        let mut size = std::mem::size_of::<u64>() as u32;
        let st = unsafe {
            RegGetValueW(
                hkey,
                PCWSTR::null(),
                name,
                RRF_RT_REG_QWORD,
                None,
                Some((&mut val as *mut u64).cast()),
                Some(&mut size),
            )
        };
        if st.is_ok() { Some(val) } else { None }
    }

    fn enum_subkeys(hkey: HKEY) -> Vec<String> {
        let mut out = Vec::new();
        let mut buf = [0u16; 512];
        let mut index = 0u32;
        loop {
            let mut len = buf.len() as u32;
            let st = unsafe {
                RegEnumKeyExW(
                    hkey,
                    index,
                    Some(PWSTR(buf.as_mut_ptr())),
                    &mut len,
                    None,
                    None,
                    None,
                    None,
                )
            };
            if st == ERROR_NO_MORE_ITEMS {
                break;
            }
            if st.is_ok() {
                out.push(String::from_utf16_lossy(&buf[..len as usize]));
            }
            index += 1;
        }
        out
    }

    fn check_key(parent: HKEY, subkey: &str, out: &mut Vec<(u64, String)>) {
        let mut wide: Vec<u16> = subkey.encode_utf16().collect();
        wide.push(0);
        let Some(child) = open_read(parent, PCWSTR(wide.as_ptr())) else {
            return;
        };
        let start = read_qword(child.0, w!("LastUsedTimeStart")).unwrap_or(0);
        let stop = read_qword(child.0, w!("LastUsedTimeStop")).unwrap_or(1);
        if start > 0 && stop == 0 {
            out.push((start, clean_consent_app_name(subkey)));
        }
    }

    let Some(root) = open_read(HKEY_CURRENT_USER, root_path) else {
        return Vec::new();
    };
    let mut found: Vec<(u64, String)> = Vec::new();
    for sub in enum_subkeys(root.0) {
        if sub.eq_ignore_ascii_case("NonPackaged") {
            let mut wide: Vec<u16> = sub.encode_utf16().collect();
            wide.push(0);
            if let Some(np) = open_read(root.0, PCWSTR(wide.as_ptr())) {
                for np_sub in enum_subkeys(np.0) {
                    check_key(np.0, &np_sub, &mut found);
                }
            }
        } else {
            check_key(root.0, &sub, &mut found);
        }
    }

    found.sort_by_key(|a| std::cmp::Reverse(a.0));
    let mut unique = Vec::new();
    for (_, name) in found {
        if !unique
            .iter()
            .any(|x: &String| x.eq_ignore_ascii_case(&name))
        {
            unique.push(name);
        }
    }
    unique
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleans_consent_subkeys_and_detects_calls() {
        assert_eq!(
            clean_consent_app_name(r"C:#Program Files#Discord#Discord.exe"),
            "Discord"
        );
        assert_eq!(clean_consent_app_name("MSTeams_8wekyb3d8bbwe"), "MSTeams");

        let payload = build_calls_privacy_payload(vec!["Discord".into()], vec![], true);
        assert!(payload.mic_active);
        assert!(payload.call_active);
        assert_eq!(payload.call_app.as_deref(), Some("Discord"));

        let mic_only = build_calls_privacy_payload(vec!["VoiceRecorder".into()], vec![], true);
        assert!(mic_only.mic_active);
        assert!(!mic_only.call_active);

        let dual = build_calls_privacy_payload(
            vec!["CustomBrowser".into()],
            vec!["CustomBrowser".into()],
            true,
        );
        assert!(dual.call_active);
        assert_eq!(dual.call_app.as_deref(), Some("CustomBrowser"));
    }

    #[test]
    fn detects_lock_key_transitions_only_on_change() {
        assert_eq!(compute_lock_transition(false, true, false, true), None);
        let caps = compute_lock_transition(false, true, true, true).expect("caps changed");
        assert_eq!(caps.changed.as_deref(), Some("caps"));
        assert!(caps.caps_lock);
    }
}
