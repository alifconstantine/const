mod frame;
mod input;
mod protocol;
mod safety;

#[cfg(windows)]
mod capture;
#[cfg(windows)]
mod hooks;
#[cfg(windows)]
mod probe;
#[cfg(windows)]
mod uia;

use std::io::{BufRead, BufWriter, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use protocol::{EngineCommand, EngineMessage, EngineRequest};
use safety::{ArbiterDecision, EngineMode};

pub struct EventSink {
    writer: Mutex<BufWriter<std::io::Stdout>>,
}

impl EventSink {
    pub fn new() -> Self {
        Self {
            writer: Mutex::new(BufWriter::new(std::io::stdout())),
        }
    }

    pub fn emit(&self, msg: &EngineMessage) {
        let Ok(line) = serde_json::to_string(msg) else {
            return;
        };
        if let Ok(mut guard) = self.writer.lock() {
            let _ = guard.write_all(line.as_bytes());
            let _ = guard.write_all(b"\n");
            let _ = guard.flush();
        }
    }
}

#[cfg(windows)]
fn init_platform() -> Result<(), String> {
    use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
    use windows::Win32::UI::HiDpi::{
        DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetProcessDpiAwarenessContext,
    };
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        if hr.is_err() {
            return Err(format!("COM init failed: {}", windows::core::Error::from(hr)));
        }
    }
    Ok(())
}

#[cfg(not(windows))]
fn init_platform() -> Result<(), String> {
    Ok(())
}

fn main() {
    let sink = Arc::new(EventSink::new());
    if let Err(err) = init_platform() {
        sink.emit(&EngineMessage::Response {
            id: 0,
            ok: false,
            result: None,
            error: Some(err),
        });
        std::process::exit(1);
    }

    #[cfg(windows)]
    let mut win_capture = capture::WinCapture::new().ok();
    #[cfg(windows)]
    let mut win_uia = uia::WinUia::new().ok();
    #[cfg(windows)]
    let mut win_hooks: Option<hooks::HookMonitor> = None;

    let win_input = Arc::new(Mutex::new(input::WinInput::default()));
    let abort_input = Arc::new(AtomicBool::new(false));
    let mut mode = EngineMode::Guide;

    sink.emit(&EngineMessage::Ready {
        version: env!("CARGO_PKG_VERSION").to_string(),
        platform: std::env::consts::OS,
    });

    let stdin = std::io::stdin();
    let mut reader = stdin.lock();
    let mut line = String::new();

    loop {
        line.clear();
        let Ok(n) = reader.read_line(&mut line) else {
            break;
        };
        if n == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        let req: EngineRequest = match serde_json::from_str(trimmed) {
            Ok(r) => r,
            Err(e) => {
                sink.emit(&EngineMessage::Response {
                    id: 0,
                    ok: false,
                    result: None,
                    error: Some(format!("invalid JSON request: {e}")),
                });
                continue;
            }
        };

        let id = req.id;
        let reply_ok = |val: serde_json::Value| {
            sink.emit(&EngineMessage::Response {
                id,
                ok: true,
                result: Some(val),
                error: None,
            });
        };
        let reply_err = |msg: String| {
            sink.emit(&EngineMessage::Response {
                id,
                ok: false,
                result: None,
                error: Some(msg),
            });
        };

        match req.cmd {
            EngineCommand::Ping => {
                reply_ok(serde_json::json!({ "ok": true, "mode": mode }));
            }
            EngineCommand::SetMode { mode: next_mode } => {
                if !next_mode.allows_send_input()
                    && let Ok(mut guard) = win_input.lock()
                {
                    guard.release_all();
                }
                #[cfg(windows)]
                if let Some(cap) = win_capture.as_mut() {
                    cap.reset_gate();
                }
                mode = next_mode;
                reply_ok(serde_json::json!({ "mode": mode }));
            }
            EngineCommand::ListMonitors => {
                #[cfg(windows)]
                {
                    if let Some(cap) = &win_capture {
                        reply_ok(serde_json::json!(cap.list_monitors()));
                    } else {
                        reply_err("capture unavailable".into());
                    }
                }
                #[cfg(not(windows))]
                reply_err("Windows only".into());
            }
            EngineCommand::ListWindows => {
                #[cfg(windows)]
                reply_ok(serde_json::json!(probe::list_windows()));
                #[cfg(not(windows))]
                reply_err("Windows only".into());
            }
            EngineCommand::ActiveTarget {
                exclude_pid,
                private_pid,
            } => {
                #[cfg(windows)]
                reply_ok(serde_json::json!(probe::active_target_window(exclude_pid, private_pid)));
                #[cfg(not(windows))]
                {
                    let _ = (exclude_pid, private_pid);
                    reply_err("Windows only".into());
                }
            }
            EngineCommand::Capture {
                display,
                max_width,
                quality,
                force,
                private_pid,
            } => {
                #[cfg(windows)]
                {
                    if let Some(cap) = win_capture.as_mut() {
                        match cap.grab(display, max_width, quality, force, private_pid) {
                            Ok(out) => reply_ok(serde_json::json!(out)),
                            Err(e) => reply_err(e),
                        }
                    } else {
                        reply_err("capture unavailable".into());
                    }
                }
                #[cfg(not(windows))]
                {
                    let _ = (display, max_width, quality, force, private_pid);
                    reply_err("Windows only".into());
                }
            }
            EngineCommand::UiaSnapshot {
                max_nodes,
                include_values,
                private_pid,
                exclude_pid,
                target_hwnd,
            } => {
                #[cfg(windows)]
                {
                    if let Some(u) = win_uia.as_mut() {
                        match u.snapshot(max_nodes, include_values, private_pid, exclude_pid, target_hwnd) {
                            Ok(els) => reply_ok(serde_json::json!(els)),
                            Err(e) => reply_err(e),
                        }
                    } else {
                        reply_err("uia unavailable".into());
                    }
                }
                #[cfg(not(windows))]
                {
                    let _ = (max_nodes, include_values, private_pid, exclude_pid, target_hwnd);
                    reply_err("Windows only".into());
                }
            }
            EngineCommand::UiaAct {
                handle,
                action,
                text,
            } => {
                if !mode.allows_uia_act() {
                    reply_err(format!("mode {mode:?} forbids uia_act (Guide/DryRun lock)"));
                    continue;
                }
                #[cfg(windows)]
                {
                    if let Some(u) = win_uia.as_ref() {
                        let allow_focus = mode.allows_send_input();
                        match u.act(handle, &action, text.as_deref(), allow_focus) {
                            Ok(status) => reply_ok(serde_json::json!({ "status": status })),
                            Err(e) => reply_err(e),
                        }
                    } else {
                        reply_err("uia unavailable".into());
                    }
                }
                #[cfg(not(windows))]
                {
                    let _ = (handle, action, text);
                    reply_err("Windows only".into());
                }
            }
            EngineCommand::Input { steps } => {
                if !mode.allows_send_input() {
                    reply_err(format!("mode {mode:?} forbids OS SendInput (requires Drive mode)"));
                    continue;
                }
                abort_input.store(false, Ordering::SeqCst);
                if let Ok(mut guard) = win_input.lock() {
                    match guard.execute(&steps, &abort_input) {
                        Ok(()) => reply_ok(serde_json::json!({ "ok": true, "steps": steps.len() })),
                        Err(e) => reply_err(e),
                    }
                } else {
                    reply_err("input lock poisoned".into());
                }
            }
            EngineCommand::ArmHooks { enabled, busy } => {
                #[cfg(windows)]
                {
                    if enabled {
                        if win_hooks.is_none() {
                            let sink_ev = Arc::clone(&sink);
                            let inp_rel = Arc::clone(&win_input);
                            let abort_ev = Arc::clone(&abort_input);
                            let cb = Arc::new(move |dec: ArbiterDecision, reason: &'static str| {
                                let kind = match dec {
                                    ArbiterDecision::KillAll => "kill_all",
                                    ArbiterDecision::Interrupt => "interrupt",
                                    ArbiterDecision::Ignore => return,
                                };
                                abort_ev.store(true, Ordering::SeqCst);
                                sink_ev.emit(&EngineMessage::HookEvent { kind, reason });
                                // Non-blocking try_lock: if execute() holds the lock, it sees abort_ev within <=25ms and releases.
                                if let Ok(mut guard) = inp_rel.try_lock() {
                                    guard.release_all();
                                }
                            });
                            match hooks::HookMonitor::start(cb) {
                                Ok(mon) => win_hooks = Some(mon),
                                Err(e) => {
                                    reply_err(e);
                                    continue;
                                }
                            }
                        }
                        if let Some(mon) = &win_hooks {
                            mon.reset_kill();
                            mon.set_busy(busy);
                        }
                        reply_ok(serde_json::json!({ "armed": true, "busy": busy }));
                    } else {
                        if let Some(mon) = win_hooks.take() {
                            mon.stop();
                        }
                        reply_ok(serde_json::json!({ "armed": false }));
                    }
                }
                #[cfg(not(windows))]
                {
                    let _ = (enabled, busy, ArbiterDecision::Ignore);
                    reply_err("Windows only".into());
                }
            }
            EngineCommand::ReleaseAll => {
                abort_input.store(true, Ordering::SeqCst);
                if let Ok(mut guard) = win_input.try_lock() {
                    guard.release_all();
                }
                reply_ok(serde_json::json!({ "released": true }));
            }
            EngineCommand::Quit => {
                reply_ok(serde_json::json!({ "bye": true }));
                break;
            }
        }
    }

    #[cfg(windows)]
    if let Some(mon) = win_hooks.take() {
        mon.stop();
    }
    if let Ok(mut guard) = win_input.lock() {
        guard.release_all();
    }
}
