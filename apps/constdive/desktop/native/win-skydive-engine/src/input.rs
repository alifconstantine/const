use std::collections::BTreeSet;
#[cfg(not(windows))]
use std::sync::atomic::AtomicBool;
use crate::protocol::InputStep;

pub fn is_extended_vk(vk: u16) -> bool {
    matches!(
        vk,
        0x21..=0x28 // PageUp, PageDown, End, Home, Left, Up, Right, Down
        | 0x2D // Insert
        | 0x2E // Delete
        | 0x5B // LWin
        | 0x5C // RWin
        | 0x5D // Apps
        | 0x6F // Divide
        | 0x90 // NumLock
        | 0xA3 // RControl
        | 0xA5 // RMenu
    )
}

pub fn parse_vk(name: &str) -> Option<u16> {
    let clean = name.trim().to_ascii_lowercase();
    match clean.as_str() {
        "ctrl" | "control" => Some(0x11),
        "lctrl" => Some(0xA2),
        "rctrl" => Some(0xA3),
        "shift" => Some(0x10),
        "lshift" => Some(0xA0),
        "rshift" => Some(0xA1),
        "alt" | "menu" => Some(0x12),
        "lalt" => Some(0xA4),
        "ralt" => Some(0xA5),
        "win" | "meta" | "super" | "cmd" | "lwin" => Some(0x5B),
        "rwin" => Some(0x5C),
        "enter" | "return" => Some(0x0D),
        "esc" | "escape" => Some(0x1B),
        "tab" => Some(0x09),
        "space" => Some(0x20),
        "backspace" | "bs" => Some(0x08),
        "delete" | "del" => Some(0x2E),
        "insert" | "ins" => Some(0x2D),
        "home" => Some(0x24),
        "end" => Some(0x23),
        "pageup" | "pgup" | "prior" => Some(0x21),
        "pagedown" | "pgdn" | "next" => Some(0x22),
        "left" | "arrowleft" => Some(0x25),
        "up" | "arrowup" => Some(0x26),
        "right" | "arrowright" => Some(0x27),
        "down" | "arrowdown" => Some(0x28),
        "capslock" => Some(0x14),
        "printscreen" | "prtsc" => Some(0x2C),
        _ => {
            if let Some(num) = clean.strip_prefix('f').and_then(|s| s.parse::<u16>().ok())
                && (1..=24).contains(&num)
            {
                return Some(0x6F + num);
            }
            let mut chars = clean.chars();
            if let (Some(ch), None) = (chars.next(), chars.next()) {
                return match ch {
                    'a'..='z' => Some((ch as u8 - b'a' + b'A') as u16),
                    '0'..='9' => Some(ch as u16),
                    '/' => Some(0xBF),
                    '.' => Some(0xBE),
                    ',' => Some(0xBC),
                    '-' => Some(0xBD),
                    '=' => Some(0xBB),
                    ';' => Some(0xBA),
                    '[' => Some(0xDB),
                    ']' => Some(0xDD),
                    '\\' => Some(0xDC),
                    '`' => Some(0xC0),
                    '\'' => Some(0xDE),
                    _ => None,
                };
            }
            match clean.as_str() {
                "plus" | "equal" | "equals" | "add" => Some(0xBB),
                "minus" | "hyphen" | "subtract" | "dash" => Some(0xBD),
                _ => None,
            }
        }
    }
}

#[inline]
pub fn normalize_scroll_notches(delta: i32) -> i32 {
    if delta == 0 {
        return 0;
    }
    if delta.abs() > 24 {
        let notches = (delta as f64 / 60.0).round() as i32;
        let signed = if notches == 0 { delta.signum() } else { notches };
        return signed.clamp(-15, 15);
    }
    delta.clamp(-15, 15)
}

const MAX_INTERPOLATED_STROKE_POINTS: usize = 4000;

/// Linearly interpolates a polyline into closely spaced integer screen points so
/// mouse strokes (e.g. drawing in Paint, Figma, or Excalidraw) render smoothly.
pub fn interpolate_polyline(points: &[[i32; 2]], step_px: f32) -> Vec<[i32; 2]> {
    if points.is_empty() {
        return Vec::new();
    }
    if points.len() == 1 {
        return vec![points[0]];
    }
    let safe_step = if step_px.is_finite() {
        step_px.clamp(1.5, 40.0) as f64
    } else {
        4.0
    };

    let mut out = Vec::with_capacity(points.len().min(MAX_INTERPOLATED_STROKE_POINTS));
    out.push(points[0]);

    for seg in points.windows(2) {
        if out.len() >= MAX_INTERPOLATED_STROKE_POINTS {
            break;
        }
        let [x0, y0] = seg[0];
        let [x1, y1] = seg[1];
        let dx = (x1 - x0) as f64;
        let dy = (y1 - y0) as f64;
        let dist = (dx * dx + dy * dy).sqrt();
        if dist < 0.5 {
            continue;
        }
        let steps = ((dist / safe_step).ceil() as usize).max(1);
        for s in 1..=steps {
            if out.len() >= MAX_INTERPOLATED_STROKE_POINTS {
                break;
            }
            let t = (s as f64) / (steps as f64);
            let px = (x0 as f64 + dx * t).round() as i32;
            let py = (y0 as f64 + dy * t).round() as i32;
            if out.last().copied() != Some([px, py]) {
                out.push([px, py]);
            }
        }
    }
    out
}

#[derive(Debug, Default)]
pub struct HeldState {
    pub keys: BTreeSet<u16>,
    pub left_down: bool,
    pub right_down: bool,
    pub middle_down: bool,
}

#[cfg(windows)]
mod win_impl {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::time::Duration;

    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        INPUT, INPUT_0, INPUT_KEYBOARD, INPUT_MOUSE, KEYBD_EVENT_FLAGS, KEYBDINPUT,
        KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, MAPVK_VK_TO_VSC,
        MOUSE_EVENT_FLAGS, MOUSEEVENTF_ABSOLUTE, MOUSEEVENTF_HWHEEL, MOUSEEVENTF_LEFTDOWN,
        MOUSEEVENTF_LEFTUP, MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, MOUSEEVENTF_MOVE,
        MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, MOUSEEVENTF_VIRTUALDESK, MOUSEEVENTF_WHEEL,
        MOUSEINPUT, MapVirtualKeyW, SendInput, VIRTUAL_KEY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetSystemMetrics, IsIconic, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN,
        SM_YVIRTUALSCREEN, SW_RESTORE, SetForegroundWindow, ShowWindow,
    };

    use super::{
        HeldState, InputStep, interpolate_polyline, is_extended_vk, normalize_scroll_notches,
        parse_vk,
    };
    use crate::safety::EVENT_TAG;

    fn abs_coords(x: i32, y: i32) -> (i32, i32) {
        unsafe {
            let vx = GetSystemMetrics(SM_XVIRTUALSCREEN);
            let vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
            let vw = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1);
            let vh = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1);
            let ax = (((x - vx) as f64) * 65535.0 / ((vw - 1).max(1) as f64)).round() as i32;
            let ay = (((y - vy) as f64) * 65535.0 / ((vh - 1).max(1) as f64)).round() as i32;
            (ax.clamp(0, 65535), ay.clamp(0, 65535))
        }
    }

    fn send_slice(inputs: &[INPUT]) -> Result<(), String> {
        if inputs.is_empty() {
            return Ok(());
        }
        let sent = unsafe { SendInput(inputs, size_of::<INPUT>() as i32) } as usize;
        if sent != inputs.len() {
            return Err(format!("input: SendInput sent {sent}/{} events (UIPI blocked?)", inputs.len()));
        }
        Ok(())
    }

    fn mouse_event(dx: i32, dy: i32, data: u32, flags: MOUSE_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_MOUSE,
            Anonymous: INPUT_0 {
                mi: MOUSEINPUT {
                    dx,
                    dy,
                    mouseData: data,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: EVENT_TAG,
                },
            },
        }
    }

    fn key_vk_event(vk: u16, up: bool) -> INPUT {
        let mut flags = KEYBD_EVENT_FLAGS(0);
        if up {
            flags |= KEYEVENTF_KEYUP;
        }
        if is_extended_vk(vk) {
            flags |= KEYEVENTF_EXTENDEDKEY;
        }
        let scan = unsafe { MapVirtualKeyW(vk as u32, MAPVK_VK_TO_VSC) } as u16;
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk),
                    wScan: scan,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: EVENT_TAG,
                },
            },
        }
    }

    fn key_unicode_pair(unit: u16) -> [INPUT; 2] {
        [
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0),
                        wScan: unit,
                        dwFlags: KEYEVENTF_UNICODE,
                        time: 0,
                        dwExtraInfo: EVENT_TAG,
                    },
                },
            },
            INPUT {
                r#type: INPUT_KEYBOARD,
                Anonymous: INPUT_0 {
                    ki: KEYBDINPUT {
                        wVk: VIRTUAL_KEY(0),
                        wScan: unit,
                        dwFlags: KEYEVENTF_UNICODE | KEYEVENTF_KEYUP,
                        time: 0,
                        dwExtraInfo: EVENT_TAG,
                    },
                },
            },
        ]
    }

    fn move_cursor(x: i32, y: i32) -> Result<(), String> {
        let (ax, ay) = abs_coords(x, y);
        send_slice(&[mouse_event(
            ax,
            ay,
            0,
            MOUSEEVENTF_MOVE | MOUSEEVENTF_ABSOLUTE | MOUSEEVENTF_VIRTUALDESK,
        )])?;
        Ok(())
    }

    #[derive(Default)]
    pub struct WinInput {
        held: HeldState,
    }

    impl WinInput {
        pub fn release_all(&mut self) {
            let mut cleanup = Vec::new();
            for vk in self.held.keys.iter().copied().rev() {
                cleanup.push(key_vk_event(vk, true));
            }
            if self.held.left_down {
                cleanup.push(mouse_event(0, 0, 0, MOUSEEVENTF_LEFTUP));
            }
            if self.held.right_down {
                cleanup.push(mouse_event(0, 0, 0, MOUSEEVENTF_RIGHTUP));
            }
            if self.held.middle_down {
                cleanup.push(mouse_event(0, 0, 0, MOUSEEVENTF_MIDDLEUP));
            }
            let _ = send_slice(&cleanup);
            self.held = HeldState::default();
        }

        pub fn execute(&mut self, steps: &[InputStep], abort: &AtomicBool) -> Result<(), String> {
            let check_abort = |this: &mut Self| -> Result<(), String> {
                if abort.load(Ordering::SeqCst) {
                    this.release_all();
                    return Err("input: aborted by user".into());
                }
                Ok(())
            };

            for step in steps {
                check_abort(self)?;
                match step {
                    InputStep::FocusWindow { hwnd } => {
                        unsafe {
                            let h = HWND(*hwnd as *mut c_void);
                            if IsIconic(h).as_bool() {
                                let _ = ShowWindow(h, SW_RESTORE);
                            }
                            let _ = SetForegroundWindow(h);
                        }
                        std::thread::sleep(Duration::from_millis(30));
                    }
                    InputStep::Move { x, y } => {
                        move_cursor(*x, *y)?;
                    }
                    InputStep::Click {
                        x,
                        y,
                        button,
                        count,
                    } => {
                        check_abort(self)?;
                        move_cursor(*x, *y)?;
                        let (down_flag, up_flag, field) = match button.as_deref() {
                            Some("right") => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, 1u8),
                            Some("middle") => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, 2u8),
                            _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, 0u8),
                        };
                        let clicks = count.unwrap_or(1).clamp(1, 3);
                        for i in 0..clicks {
                            check_abort(self)?;
                            match field {
                                1 => self.held.right_down = true,
                                2 => self.held.middle_down = true,
                                _ => self.held.left_down = true,
                            }
                            send_slice(&[mouse_event(0, 0, 0, down_flag)])?;
                            std::thread::sleep(Duration::from_millis(12));
                            send_slice(&[mouse_event(0, 0, 0, up_flag)])?;
                            match field {
                                1 => self.held.right_down = false,
                                2 => self.held.middle_down = false,
                                _ => self.held.left_down = false,
                            }
                            if i + 1 < clicks {
                                std::thread::sleep(Duration::from_millis(35));
                            }
                        }
                    }
                    InputStep::Drag { x1, y1, x2, y2 } => {
                        check_abort(self)?;
                        move_cursor(*x1, *y1)?;
                        std::thread::sleep(Duration::from_millis(10));
                        self.held.left_down = true;
                        send_slice(&[mouse_event(0, 0, 0, MOUSEEVENTF_LEFTDOWN)])?;
                        std::thread::sleep(Duration::from_millis(18));
                        let path = interpolate_polyline(&[[*x1, *y1], [*x2, *y2]], 6.0);
                        for pt in path.iter().skip(1) {
                            check_abort(self)?;
                            move_cursor(pt[0], pt[1])?;
                            std::thread::sleep(Duration::from_millis(4));
                        }
                        std::thread::sleep(Duration::from_millis(18));
                        send_slice(&[mouse_event(0, 0, 0, MOUSEEVENTF_LEFTUP)])?;
                        self.held.left_down = false;
                    }
                    InputStep::Stroke {
                        points,
                        button,
                        step_px,
                        step_ms,
                    } => {
                        if points.len() < 2 {
                            continue;
                        }
                        check_abort(self)?;
                        let (down_flag, up_flag, field) = match button.as_deref() {
                            Some("right") => (MOUSEEVENTF_RIGHTDOWN, MOUSEEVENTF_RIGHTUP, 1u8),
                            Some("middle") => (MOUSEEVENTF_MIDDLEDOWN, MOUSEEVENTF_MIDDLEUP, 2u8),
                            _ => (MOUSEEVENTF_LEFTDOWN, MOUSEEVENTF_LEFTUP, 0u8),
                        };
                        let dense = interpolate_polyline(points, step_px.unwrap_or(4.0));
                        if dense.is_empty() {
                            continue;
                        }
                        let delay = Duration::from_millis(step_ms.unwrap_or(5).clamp(1, 30));

                        move_cursor(dense[0][0], dense[0][1])?;
                        std::thread::sleep(Duration::from_millis(12));
                        match field {
                            1 => self.held.right_down = true,
                            2 => self.held.middle_down = true,
                            _ => self.held.left_down = true,
                        }
                        send_slice(&[mouse_event(0, 0, 0, down_flag)])?;
                        std::thread::sleep(Duration::from_millis(12));

                        for pt in dense.iter().skip(1) {
                            check_abort(self)?;
                            move_cursor(pt[0], pt[1])?;
                            std::thread::sleep(delay);
                        }

                        send_slice(&[mouse_event(0, 0, 0, up_flag)])?;
                        match field {
                            1 => self.held.right_down = false,
                            2 => self.held.middle_down = false,
                            _ => self.held.left_down = false,
                        }
                        std::thread::sleep(Duration::from_millis(15));
                    }
                    InputStep::Scroll { x, y, dx, dy } => {
                        move_cursor(*x, *y)?;
                        let norm_dy = normalize_scroll_notches(*dy);
                        let norm_dx = normalize_scroll_notches(*dx);
                        if norm_dy != 0 {
                            send_slice(&[mouse_event(0, 0, (norm_dy * 120) as u32, MOUSEEVENTF_WHEEL)])?;
                        }
                        if norm_dx != 0 {
                            send_slice(&[mouse_event(0, 0, (norm_dx * 120) as u32, MOUSEEVENTF_HWHEEL)])?;
                        }
                    }
                    InputStep::Type { text, pacing_ms } => {
                        // Workaround for Notepad / WinUI VK_PACKET repeat bug: pace short bursts cleanly.
                        let delay = pacing_ms.unwrap_or(8).min(50);
                        for unit in text.encode_utf16() {
                            check_abort(self)?;
                            if unit == b'\r' as u16 {
                                continue;
                            }
                            if unit == b'\n' as u16 {
                                let enter = key_vk_event(0x0D, false);
                                let enter_up = key_vk_event(0x0D, true);
                                send_slice(&[enter, enter_up])?;
                            } else if unit == b'\t' as u16 {
                                let tab = key_vk_event(0x09, false);
                                let tab_up = key_vk_event(0x09, true);
                                send_slice(&[tab, tab_up])?;
                            } else {
                                let pair = key_unicode_pair(unit);
                                send_slice(&pair)?;
                            }
                            if delay > 0 {
                                std::thread::sleep(Duration::from_millis(delay));
                            }
                        }
                    }
                    InputStep::Key { key, modifiers } => {
                        let main_vk = parse_vk(key)
                            .ok_or_else(|| format!("input: unknown key '{key}'"))?;
                        let mut mod_vks = Vec::with_capacity(modifiers.len());
                        for m in modifiers {
                            let mv = parse_vk(m)
                                .ok_or_else(|| format!("input: unknown modifier '{m}'"))?;
                            mod_vks.push(mv);
                        }
                        for &mv in &mod_vks {
                            self.held.keys.insert(mv);
                            send_slice(&[key_vk_event(mv, false)])?;
                        }
                        self.held.keys.insert(main_vk);
                        send_slice(&[key_vk_event(main_vk, false)])?;
                        std::thread::sleep(Duration::from_millis(12));
                        send_slice(&[key_vk_event(main_vk, true)])?;
                        self.held.keys.remove(&main_vk);
                        for &mv in mod_vks.iter().rev() {
                            send_slice(&[key_vk_event(mv, true)])?;
                            self.held.keys.remove(&mv);
                        }
                    }
                    InputStep::Wait { ms } => {
                        let mut remaining = (*ms).min(5000);
                        while remaining > 0 {
                            check_abort(self)?;
                            let slice = remaining.min(25);
                            std::thread::sleep(Duration::from_millis(slice));
                            remaining -= slice;
                        }
                    }
                }
            }
            Ok(())
        }
    }
}

#[cfg(windows)]
pub use win_impl::WinInput;

#[cfg(not(windows))]
#[derive(Default)]
pub struct WinInput;

#[cfg(not(windows))]
impl WinInput {
    pub fn release_all(&mut self) {}
    pub fn execute(&mut self, _steps: &[InputStep], _abort: &AtomicBool) -> Result<(), String> {
        Err("input: Windows only".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_vks_and_marks_extended_navigation_keys() {
        assert_eq!(parse_vk("ctrl"), Some(0x11));
        assert_eq!(parse_vk("Enter"), Some(0x0D));
        assert_eq!(parse_vk("delete"), Some(0x2E));
        assert!(is_extended_vk(0x2E));
        assert!(is_extended_vk(0x25));
        assert!(!is_extended_vk(b'A' as u16));
        assert_eq!(parse_vk("f12"), Some(0x7B));
        assert_eq!(parse_vk("plus"), Some(0xBB));
        assert_eq!(parse_vk("minus"), Some(0xBD));
        assert_eq!(parse_vk("unknown_key_xyz"), None);
    }

    #[test]
    fn normalizes_and_clamps_scroll_notches() {
        assert_eq!(normalize_scroll_notches(0), 0);
        assert_eq!(normalize_scroll_notches(-4), -4);
        assert_eq!(normalize_scroll_notches(300), 5);
        assert_eq!(normalize_scroll_notches(-600), -10);
        assert_eq!(normalize_scroll_notches(5000), 15);
        assert_eq!(normalize_scroll_notches(-5000), -15);
        assert_eq!(normalize_scroll_notches(25), 1);
    }

    #[test]
    fn interpolates_polylines_smoothly_with_dedup_and_cap() {
        let line = interpolate_polyline(&[[0, 0], [20, 0]], 5.0);
        assert_eq!(line.first().copied(), Some([0, 0]));
        assert_eq!(line.last().copied(), Some([20, 0]));
        assert_eq!(line.len(), 5);

        let multi = interpolate_polyline(&[[10, 10], [10, 10], [20, 10], [20, 20]], 5.0);
        assert_eq!(multi.first().copied(), Some([10, 10]));
        assert_eq!(multi.last().copied(), Some([20, 20]));
        assert!(multi.windows(2).all(|w| w[0] != w[1]));

        let huge = interpolate_polyline(&[[0, 0], [50000, 0]], 1.5);
        assert!(huge.len() <= MAX_INTERPOLATED_STROKE_POINTS);
    }
}
