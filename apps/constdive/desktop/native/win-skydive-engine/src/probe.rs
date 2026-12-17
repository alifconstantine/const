#![cfg(windows)]

use std::collections::HashMap;
use std::ffi::c_void;
use windows::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, HWND, LPARAM, RECT, WAIT_TIMEOUT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::System::Threading::{
    GetProcessTimes, OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_SYNCHRONIZE, QueryFullProcessImageNameW, WaitForSingleObject,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumChildWindows, EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowRect,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible,
};
use windows::core::{BOOL, PWSTR};

use crate::protocol::WindowEntry;

struct OwnedProcess(HANDLE);

impl Drop for OwnedProcess {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

fn open_process(pid: u32) -> Option<OwnedProcess> {
    if pid == 0 {
        return None;
    }
    unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE, false, pid) }
        .ok()
        .map(OwnedProcess)
}

pub fn hwnd(raw: isize) -> HWND {
    HWND(raw as *mut c_void)
}

pub fn pid_of(window: HWND) -> u32 {
    let mut pid = 0u32;
    unsafe {
        GetWindowThreadProcessId(window, Some(&mut pid));
    }
    pid
}

pub fn foreground_hwnd() -> isize {
    unsafe { GetForegroundWindow().0 as isize }
}

pub fn start_time(pid: u32) -> Option<u64> {
    let proc = open_process(pid)?;
    if unsafe { WaitForSingleObject(proc.0, 0) } != WAIT_TIMEOUT {
        return None;
    }
    let (mut created, mut exited, mut kernel, mut user) = (
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
        FILETIME::default(),
    );
    unsafe { GetProcessTimes(proc.0, &mut created, &mut exited, &mut kernel, &mut user) }.ok()?;
    let ticks = ((created.dwHighDateTime as u64) << 32) | (created.dwLowDateTime as u64);
    (ticks != 0).then_some(ticks)
}

pub fn image_name(pid: u32) -> String {
    let Some(proc) = open_process(pid) else {
        return String::new();
    };
    let mut buf = vec![0u16; 512];
    let mut len = buf.len() as u32;
    if unsafe {
        QueryFullProcessImageNameW(proc.0, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len)
    }
    .is_err()
    {
        return String::new();
    }
    let full = String::from_utf16_lossy(&buf[..len as usize]);
    full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string()
}

fn read_text(window: HWND) -> String {
    let mut buf = vec![0u16; 256];
    let n = unsafe { GetWindowTextW(window, &mut buf) };
    if n <= 0 {
        String::new()
    } else {
        String::from_utf16_lossy(&buf[..n as usize]).trim().to_string()
    }
}

fn read_class(window: HWND) -> String {
    let mut buf = vec![0u16; 128];
    let n = unsafe { GetClassNameW(window, &mut buf) };
    if n <= 0 {
        String::new()
    } else {
        String::from_utf16_lossy(&buf[..n as usize]).trim().to_string()
    }
}

fn window_rect(window: HWND) -> [i32; 4] {
    let mut rect = RECT::default();
    let ok = unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut _ as *mut c_void,
            size_of::<RECT>() as u32,
        )
    }
    .is_ok();
    if !ok {
        let _ = unsafe { GetWindowRect(window, &mut rect) };
    }
    [
        rect.left,
        rect.top,
        (rect.right - rect.left).max(0),
        (rect.bottom - rect.top).max(0),
    ]
}

fn is_cloaked(window: HWND) -> bool {
    let mut cloaked = 0u32;
    let ok = unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut c_void,
            size_of::<u32>() as u32,
        )
    }
    .is_ok();
    ok && cloaked != 0
}

unsafe extern "system" fn collect_window(window: HWND, lparam: LPARAM) -> BOOL {
    if !unsafe { IsWindowVisible(window) }.as_bool() || unsafe { IsIconic(window) }.as_bool() {
        return BOOL(1);
    }
    if is_cloaked(window) {
        return BOOL(1);
    }
    let rect = window_rect(window);
    if rect[2] < 40 || rect[3] < 30 {
        return BOOL(1);
    }
    let pid = pid_of(window);
    if pid == 0 {
        return BOOL(1);
    }
    let vec = unsafe { &mut *(lparam.0 as *mut Vec<HWND>) };
    vec.push(window);
    BOOL(1)
}

unsafe extern "system" fn find_child_diff_pid(child: HWND, lparam: LPARAM) -> BOOL {
    let state = unsafe { &mut *(lparam.0 as *mut (u32, Option<(u32, isize)>)) };
    let cpid = pid_of(child);
    if cpid != 0 && cpid != state.0 {
        state.1 = Some((cpid, child.0 as isize));
        return BOOL(0);
    }
    BOOL(1)
}

/// Resolves Store/UWP `ApplicationFrameWindow` hosts to the real `CoreWindow` child.
pub fn owner_of(window: HWND) -> (u32, isize) {
    let root_pid = pid_of(window);
    let class = read_class(window);
    if class == "ApplicationFrameWindow" {
        let mut state: (u32, Option<(u32, isize)>) = (root_pid, None);
        let _ = unsafe {
            EnumChildWindows(
                Some(window),
                Some(find_child_diff_pid),
                LPARAM(&mut state as *mut _ as isize),
            )
        };
        if let Some(found) = state.1 {
            return found;
        }
    }
    (root_pid, window.0 as isize)
}

pub fn list_windows() -> Vec<WindowEntry> {
    let mut hwnds: Vec<HWND> = Vec::new();
    let _ = unsafe { EnumWindows(Some(collect_window), LPARAM(&mut hwnds as *mut _ as isize)) };

    let mut start_cache: HashMap<u32, Option<u64>> = HashMap::new();
    let mut name_cache: HashMap<u32, String> = HashMap::new();
    let mut out = Vec::with_capacity(hwnds.len());

    for w in hwnds {
        let (owner_pid, _) = owner_of(w);
        let start = *start_cache
            .entry(owner_pid)
            .or_insert_with(|| start_time(owner_pid));
        let Some(start_t) = start else {
            continue;
        };
        let proc_name = name_cache
            .entry(owner_pid)
            .or_insert_with(|| image_name(owner_pid))
            .clone();
        let title = read_text(w);
        let class_name = read_class(w);
        if title.is_empty() && class_name == "Windows.UI.Core.CoreWindow" {
            continue;
        }
        out.push(WindowEntry {
            hwnd: w.0 as isize,
            pid: owner_pid,
            start_time: start_t,
            title,
            class_name,
            process_name: proc_name,
            rect: window_rect(w),
        });
    }
    out
}

pub fn active_target_window(
    exclude_pid: Option<u32>,
    private_pid: Option<u32>,
) -> Option<WindowEntry> {
    let fg = foreground_hwnd();
    if fg != 0 {
        let fg_win = hwnd(fg);
        let (owner_pid, _) = owner_of(fg_win);
        let blocked = owner_pid == 0
            || exclude_pid.is_some_and(|p| p == owner_pid)
            || private_pid.is_some_and(|p| p == owner_pid);
        if !blocked
            && let Some(start_t) = start_time(owner_pid)
        {
            let rect = window_rect(fg_win);
            if rect[2] >= 80 && rect[3] >= 50 {
                return Some(WindowEntry {
                    hwnd: fg,
                    pid: owner_pid,
                    start_time: start_t,
                    title: read_text(fg_win),
                    class_name: read_class(fg_win),
                    process_name: image_name(owner_pid),
                    rect,
                });
            }
        }
    }

    list_windows().into_iter().find(|w| {
        !exclude_pid.is_some_and(|p| p == w.pid)
            && !private_pid.is_some_and(|p| p == w.pid)
            && w.rect[2] >= 120
            && w.rect[3] >= 80
    })
}
