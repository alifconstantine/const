pub struct FullscreenWatcher {
    last_active: bool,
}

impl Default for FullscreenWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl FullscreenWatcher {
    pub fn new() -> Self {
        Self { last_active: false }
    }

    pub fn poll(&mut self, force: bool) -> Option<bool> {
        let active = is_fullscreen_active();
        let changed = active != self.last_active;
        self.last_active = active;
        if force || changed { Some(active) } else { None }
    }
}

#[cfg(windows)]
fn is_fullscreen_active() -> bool {
    use std::mem::size_of;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MONITOR_DEFAULTTONULL, MONITORINFO, MonitorFromWindow,
    };
    use windows::Win32::UI::Shell::{
        QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
        SHQueryUserNotificationState,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_STYLE, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect, IsIconic,
        IsWindowVisible, MONITORINFOF_PRIMARY, WS_CAPTION,
    };

    const IGNORED_CLASSES: &[&str] = &[
        "Progman",
        "WorkerW",
        "Shell_TrayWnd",
        "Shell_SecondaryTrayWnd",
        "NotifyIconOverflowWindow",
        "TaskListThumbnailWnd",
    ];

    fn is_ignored_shell(hwnd: HWND) -> bool {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        if len <= 0 {
            return false;
        }
        let class_name = String::from_utf16_lossy(&buf[..len as usize]);
        IGNORED_CLASSES.iter().any(|&c| class_name == c)
    }

    fn primary_mon(hwnd: HWND) -> Option<MONITORINFO> {
        let hmon = unsafe { MonitorFromWindow(hwnd, MONITOR_DEFAULTTONULL) };
        if hmon.0.is_null() {
            return None;
        }
        let mut mi = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !unsafe { GetMonitorInfoW(hmon, &mut mi) }.as_bool() {
            return None;
        }
        if (mi.dwFlags & MONITORINFOF_PRIMARY) == 0 {
            return None;
        }
        Some(mi)
    }

    let fg = unsafe { GetForegroundWindow() };
    if !fg.0.is_null() && is_ignored_shell(fg) {
        return false;
    }

    if let Ok(state) = unsafe { SHQueryUserNotificationState() } {
        if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE {
            return true;
        }
        if state == QUNS_BUSY && !fg.0.is_null() && primary_mon(fg).is_some() {
            return true;
        }
    }

    if fg.0.is_null()
        || !unsafe { IsWindowVisible(fg) }.as_bool()
        || unsafe { IsIconic(fg) }.as_bool()
    {
        return false;
    }

    let Some(mi) = primary_mon(fg) else {
        return false;
    };

    let mut wr = RECT::default();
    if unsafe { GetWindowRect(fg, &mut wr) }.is_err() {
        return false;
    }
    let style = unsafe { GetWindowLongW(fg, GWL_STYLE) } as u32;
    let has_caption = (style & WS_CAPTION.0) == WS_CAPTION.0;
    is_fullscreen_geometry(
        [wr.left, wr.top, wr.right, wr.bottom],
        [
            mi.rcMonitor.left,
            mi.rcMonitor.top,
            mi.rcMonitor.right,
            mi.rcMonitor.bottom,
        ],
        [
            mi.rcWork.left,
            mi.rcWork.top,
            mi.rcWork.right,
            mi.rcWork.bottom,
        ],
        has_caption,
    )
}

#[cfg(not(windows))]
fn is_fullscreen_active() -> bool {
    false
}

pub fn is_fullscreen_geometry(
    win: [i32; 4],
    mon: [i32; 4],
    work: [i32; 4],
    has_caption: bool,
) -> bool {
    let covers = win[0] <= mon[0] && win[1] <= mon[1] && win[2] >= mon[2] && win[3] >= mon[3];
    if !covers {
        return false;
    }
    if !has_caption {
        return true;
    }
    let exact = win == mon;
    let taskbar = work != mon;
    exact && taskbar
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn distinguishes_maximized_from_fullscreen() {
        let mon = [0, 0, 1920, 1080];
        let work = [0, 0, 1920, 1032];
        assert!(!is_fullscreen_geometry(
            [-8, -8, 1928, 1040],
            mon,
            work,
            true
        ));
        assert!(is_fullscreen_geometry(mon, mon, work, false));
        assert!(is_fullscreen_geometry(mon, mon, work, true));
    }
}
