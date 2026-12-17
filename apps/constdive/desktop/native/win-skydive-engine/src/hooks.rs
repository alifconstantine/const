#![cfg(windows)]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use windows::Win32::Foundation::{HINSTANCE, LPARAM, LRESULT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, GetMessageW, HC_ACTION, KBDLLHOOKSTRUCT, MSG,
    MSLLHOOKSTRUCT, PostThreadMessageW, SetWindowsHookExW, TranslateMessage, UnhookWindowsHookEx,
    WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP,
    WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEHWHEEL, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_QUIT,
    WM_RBUTTONDOWN, WM_RBUTTONUP, WM_SYSKEYDOWN, WM_SYSKEYUP, WM_XBUTTONDOWN, WM_XBUTTONUP,
};

use crate::safety::{ArbiterDecision, InputArbiter, Pumped, UserEvent, UserEventKind, hooks_lost_events, pumped};

const VK_ESCAPE: u32 = 0x1B;

struct HookContext {
    arbiter: Mutex<InputArbiter>,
    busy: AtomicBool,
    on_decision: Arc<dyn Fn(ArbiterDecision, &'static str) + Send + Sync>,
}

static HOOK_CTX: OnceLock<Mutex<Option<Arc<HookContext>>>> = OnceLock::new();
static CLOCK: OnceLock<Instant> = OnceLock::new();

fn now_secs() -> f64 {
    CLOCK.get_or_init(Instant::now).elapsed().as_secs_f64()
}

fn dispatch_event(event: UserEvent) {
    let Some(lock) = HOOK_CTX.get() else { return };
    let Ok(guard) = lock.lock() else { return };
    let Some(ctx) = guard.as_ref().cloned() else { return };
    let busy = ctx.busy.load(Ordering::SeqCst);
    let decision = {
        let Ok(mut arb) = ctx.arbiter.lock() else { return };
        arb.observe(event, busy)
    };
    if decision != ArbiterDecision::Ignore {
        let reason = match decision {
            ArbiterDecision::KillAll => "esc_twice",
            ArbiterDecision::Interrupt => "user_input",
            ArbiterDecision::Ignore => "",
        };
        (ctx.on_decision)(decision, reason);
    }
}

unsafe extern "system" fn keyboard_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let k = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let kind = match wparam.0 as u32 {
            WM_KEYDOWN | WM_SYSKEYDOWN => Some(UserEventKind::KeyDown {
                escape: k.vkCode == VK_ESCAPE,
            }),
            WM_KEYUP | WM_SYSKEYUP => Some(UserEventKind::KeyUp),
            _ => None,
        };
        if let Some(kind) = kind {
            dispatch_event(UserEvent {
                kind,
                tag: k.dwExtraInfo,
                t: now_secs(),
            });
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let m = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        let kind = match wparam.0 as u32 {
            WM_MOUSEMOVE => Some(UserEventKind::MouseMove),
            WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN => {
                Some(UserEventKind::MouseDown)
            }
            WM_LBUTTONUP | WM_RBUTTONUP | WM_MBUTTONUP | WM_XBUTTONUP => {
                Some(UserEventKind::MouseUp)
            }
            WM_MOUSEWHEEL | WM_MOUSEHWHEEL => Some(UserEventKind::Scroll),
            _ => None,
        };
        if let Some(kind) = kind {
            dispatch_event(UserEvent {
                kind,
                tag: m.dwExtraInfo,
                t: now_secs(),
            });
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

pub struct HookMonitor {
    ctx: Arc<HookContext>,
    thread_id: Mutex<Option<u32>>,
}

impl HookMonitor {
    pub fn start(
        on_decision: Arc<dyn Fn(ArbiterDecision, &'static str) + Send + Sync>,
    ) -> Result<Self, String> {
        now_secs();
        let ctx = Arc::new(HookContext {
            arbiter: Mutex::new(InputArbiter::new()),
            busy: AtomicBool::new(false),
            on_decision: Arc::clone(&on_decision),
        });
        let global = HOOK_CTX.get_or_init(|| Mutex::new(None));
        *global.lock().map_err(|_| "hooks: poisoned")? = Some(Arc::clone(&ctx));

        let (ready_tx, ready_rx) = channel::<Result<u32, String>>();
        let ctx_fail = Arc::clone(&ctx);
        std::thread::Builder::new()
            .name("const-skydive-hooks".into())
            .spawn(move || unsafe {
                let module = GetModuleHandleW(None).ok().map(|m| HINSTANCE(m.0));
                let kb = SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_hook), module, 0);
                let ms = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), module, 0);
                let (kb, ms) = match (kb, ms) {
                    (Ok(k), Ok(m)) => (k, m),
                    (k, m) => {
                        if let Ok(h) = k {
                            let _ = UnhookWindowsHookEx(h);
                        }
                        if let Ok(h) = m {
                            let _ = UnhookWindowsHookEx(h);
                        }
                        let _ = ready_tx.send(Err("hooks: SetWindowsHookExW failed".into()));
                        return;
                    }
                };
                let _ = ready_tx.send(Ok(GetCurrentThreadId()));
                let mut msg = MSG::default();
                loop {
                    match pumped(GetMessageW(&mut msg, None, 0, 0).0) {
                        Pumped::Message => {
                            let _ = TranslateMessage(&msg);
                            DispatchMessageW(&msg);
                        }
                        Pumped::Quit => break,
                        Pumped::Failed => {
                            // Fail safe if hook loop dies unexpectedly.
                            for ev in hooks_lost_events(now_secs()) {
                                if let Ok(mut arb) = ctx_fail.arbiter.lock() {
                                    let _ = arb.observe(ev, true);
                                }
                            }
                            (ctx_fail.on_decision)(ArbiterDecision::KillAll, "hooks_lost");
                            break;
                        }
                    }
                }
                let _ = UnhookWindowsHookEx(kb);
                let _ = UnhookWindowsHookEx(ms);
            })
            .map_err(|e| format!("hooks: spawn failed: {e}"))?;

        let tid = ready_rx
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| "hooks: hook thread timed out")??;

        Ok(Self {
            ctx,
            thread_id: Mutex::new(Some(tid)),
        })
    }

    pub fn set_busy(&self, busy: bool) {
        self.ctx.busy.store(busy, Ordering::SeqCst);
    }

    pub fn reset_kill(&self) {
        if let Ok(mut arb) = self.ctx.arbiter.lock() {
            arb.reset_kill();
        }
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.thread_id.lock()
            && let Some(tid) = guard.take()
        {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
        if let Some(lock) = HOOK_CTX.get()
            && let Ok(mut guard) = lock.lock()
        {
            *guard = None;
        }
    }
}

impl Drop for HookMonitor {
    fn drop(&mut self) {
        self.stop();
    }
}
