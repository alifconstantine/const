mod bluetooth;
mod controls;
mod fullscreen;
mod media;
mod power;
mod protocol;
mod system;
mod watchers;
mod wifi;

use std::io::{BufRead, BufWriter, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, Instant};

use bluetooth::{BluetoothWatcher, open_bluetooth_settings};
use controls::{ControlsCmd, ControlsHandle};
use fullscreen::FullscreenWatcher;
use media::{MediaCmd, run_media_worker};
use power::PowerWatcher;
use protocol::{SensorCommand, SensorEvent};
use system::SystemSampler;
use watchers::{CallsPrivacyWatcher, LockKeysWatcher};
use wifi::{WifiWatcher, open_wifi_settings};

pub struct EventSink {
    writer: Mutex<BufWriter<std::io::Stdout>>,
}

impl EventSink {
    pub fn new() -> Self {
        Self {
            writer: Mutex::new(BufWriter::new(std::io::stdout())),
        }
    }

    pub fn emit(&self, event: &SensorEvent) {
        let Ok(line) = serde_json::to_string(event) else {
            return;
        };
        if let Ok(mut guard) = self.writer.lock() {
            let _ = guard.write_all(line.as_bytes());
            let _ = guard.write_all(b"\n");
            let _ = guard.flush();
        }
    }
}

impl Default for EventSink {
    fn default() -> Self {
        Self::new()
    }
}

fn main() {
    let sink = Arc::new(EventSink::new());
    let stop = Arc::new(AtomicBool::new(false));
    let system_enabled = Arc::new(AtomicBool::new(false));
    let force_refresh = Arc::new(AtomicBool::new(true));

    let (media_tx, media_rx) = mpsc::channel::<MediaCmd>();
    let controls_handle = ControlsHandle::spawn(Arc::clone(&sink));
    let controls_tx = controls_handle.sender();

    let media_sink = Arc::clone(&sink);
    let media_handle = std::thread::Builder::new()
        .name("notch-media-sensor".into())
        .spawn(move || {
            run_media_worker(media_rx, |payload| {
                media_sink.emit(&SensorEvent::Media(payload));
            });
        })
        .ok();

    let stop_cmd = Arc::clone(&stop);
    let sys_cmd = Arc::clone(&system_enabled);
    let refresh_cmd = Arc::clone(&force_refresh);
    let media_cmd_tx = media_tx.clone();
    let controls_cmd_tx = controls_tx.clone();

    std::thread::Builder::new()
        .name("notch-stdin-cmd".into())
        .spawn(move || {
            let stdin = std::io::stdin();
            let mut reader = stdin.lock();
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) | Err(_) => {
                        stop_cmd.store(true, Ordering::SeqCst);
                        let _ = media_cmd_tx.send(MediaCmd::Quit);
                        break;
                    }
                    Ok(_) => {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        let Ok(cmd) = serde_json::from_str::<SensorCommand>(trimmed) else {
                            continue;
                        };
                        match cmd {
                            SensorCommand::Media { action, value } => {
                                let mapped = match action.as_str() {
                                    "toggle" => Some(MediaCmd::Toggle),
                                    "next" => Some(MediaCmd::Next),
                                    "prev" => Some(MediaCmd::Prev),
                                    "seek_fraction" => Some(MediaCmd::SeekFraction(value)),
                                    "seek_delta" => Some(MediaCmd::SeekDelta(value)),
                                    _ => None,
                                };
                                if let Some(m) = mapped {
                                    let _ = media_cmd_tx.send(m);
                                }
                            }
                            SensorCommand::Control {
                                action,
                                value,
                                target,
                            } => {
                                let _ = controls_cmd_tx.send(ControlsCmd::Apply {
                                    action,
                                    value,
                                    target,
                                });
                            }
                            SensorCommand::SetSystemMonitor { enabled } => {
                                sys_cmd.store(enabled, Ordering::SeqCst);
                            }
                            SensorCommand::RefreshAll => {
                                refresh_cmd.store(true, Ordering::SeqCst);
                                let _ = media_cmd_tx.send(MediaCmd::Refresh);
                                let _ = controls_cmd_tx.send(ControlsCmd::Poll {
                                    force: true,
                                    include_radios: true,
                                });
                            }
                            SensorCommand::OpenOsSettings { target } => match target.as_str() {
                                "wifi" => open_wifi_settings(),
                                "bluetooth" => open_bluetooth_settings(),
                                _ => {}
                            },
                            SensorCommand::Quit => {
                                stop_cmd.store(true, Ordering::SeqCst);
                                let _ = media_cmd_tx.send(MediaCmd::Quit);
                                break;
                            }
                        }
                    }
                }
            }
        })
        .ok();

    sink.emit(&SensorEvent::Ready { version: 1 });

    let mut lock_keys = LockKeysWatcher::new();
    let mut power = PowerWatcher::new();
    let mut calls_privacy = CallsPrivacyWatcher::new();
    let mut wifi = WifiWatcher::new();
    let mut bluetooth = BluetoothWatcher::new();
    let mut fullscreen = FullscreenWatcher::new();
    let mut system = SystemSampler::new();

    sink.emit(&SensorEvent::LockKeys(lock_keys.current()));
    sink.emit(&SensorEvent::Power(power.current()));

    let mut last_1s = Instant::now() - Duration::from_secs(10);
    let mut last_bt_wifi = Instant::now() - Duration::from_secs(10);
    let mut was_system_enabled = false;

    while !stop.load(Ordering::SeqCst) {
        let force = force_refresh.swap(false, Ordering::SeqCst);

        if let Some(ev) = lock_keys.poll() {
            sink.emit(&SensorEvent::LockKeys(ev));
        } else if force {
            sink.emit(&SensorEvent::LockKeys(lock_keys.current()));
        }

        let now = Instant::now();
        if force || now.duration_since(last_1s) >= Duration::from_secs(1) {
            last_1s = now;
            if let Some(ev) = power.poll(force) {
                sink.emit(&SensorEvent::Power(ev));
            }
            if let Some(ev) = calls_privacy.poll(force) {
                sink.emit(&SensorEvent::CallsPrivacy(ev));
            }
            if let Some(active) = fullscreen.poll(force) {
                sink.emit(&SensorEvent::Fullscreen { active });
            }
            let sys_on = system_enabled.load(Ordering::SeqCst);
            if sys_on {
                if !was_system_enabled {
                    // Warm baseline before first sample if newly enabled.
                    let _ = system.sample();
                }
                sink.emit(&SensorEvent::System(system.sample()));
            }
            was_system_enabled = sys_on;
            let _ = controls_tx.send(ControlsCmd::Poll {
                force: false,
                include_radios: false,
            });
        }

        if force || now.duration_since(last_bt_wifi) >= Duration::from_millis(2500) {
            last_bt_wifi = now;
            if let Some(ev) = wifi.poll(force) {
                sink.emit(&SensorEvent::Wifi(ev));
            }
            if let Some(ev) = bluetooth.poll(force) {
                sink.emit(&SensorEvent::Bluetooth(ev));
            }
            let _ = controls_tx.send(ControlsCmd::Poll {
                force: false,
                include_radios: true,
            });
        }

        std::thread::sleep(Duration::from_millis(120));
    }

    controls_handle.shutdown();
    let _ = media_tx.send(MediaCmd::Quit);
    if let Some(handle) = media_handle {
        let _ = handle.join();
    }
}
