use serde::{Deserialize, Serialize};

/// Tag stamped into `dwExtraInfo` on every synthetic SendInput event so our
/// low-level hooks ignore agent input while treating external input as human.
pub const EVENT_TAG: usize = 0x05C7_D1FE;

pub const ESC_KILL_WINDOW_SECS: f64 = 1.0;
pub const MOUSE_TAKEOVER_WINDOW_SECS: f64 = 0.25;
pub const MOUSE_TAKEOVER_COUNT: usize = 3;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum EngineMode {
    #[default]
    Guide,
    DryRun,
    Background,
    Drive,
}

impl EngineMode {
    pub fn allows_send_input(self) -> bool {
        matches!(self, EngineMode::Drive)
    }

    pub fn allows_uia_act(self) -> bool {
        matches!(self, EngineMode::Background | EngineMode::Drive)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UserEventKind {
    KeyDown { escape: bool },
    KeyUp,
    MouseMove,
    MouseDown,
    MouseUp,
    Scroll,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct UserEvent {
    pub kind: UserEventKind,
    pub tag: usize,
    pub t: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ArbiterDecision {
    Ignore,
    Interrupt,
    KillAll,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Pumped {
    Message,
    Quit,
    Failed,
}

pub fn pumped(get_message_ret: i32) -> Pumped {
    match get_message_ret {
        0 => Pumped::Quit,
        -1 => Pumped::Failed,
        _ => Pumped::Message,
    }
}

pub fn hooks_lost_events(t: f64) -> [UserEvent; 2] {
    [
        UserEvent {
            kind: UserEventKind::KeyDown { escape: true },
            tag: 0,
            t,
        },
        UserEvent {
            kind: UserEventKind::KeyDown { escape: true },
            tag: 0,
            t: t + 0.01,
        },
    ]
}

#[derive(Debug, Default)]
pub struct InputArbiter {
    last_esc_t: Option<f64>,
    move_times: Vec<f64>,
    pub killed: bool,
}

impl InputArbiter {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn reset_kill(&mut self) {
        self.killed = false;
        self.last_esc_t = None;
        self.move_times.clear();
    }

    pub fn observe(&mut self, event: UserEvent, busy: bool) -> ArbiterDecision {
        if event.tag == EVENT_TAG {
            return ArbiterDecision::Ignore;
        }

        match event.kind {
            UserEventKind::KeyDown { escape: true } => {
                if let Some(prev) = self.last_esc_t
                    && (event.t - prev) <= ESC_KILL_WINDOW_SECS
                {
                    self.killed = true;
                    self.last_esc_t = None;
                    self.move_times.clear();
                    return ArbiterDecision::KillAll;
                }
                self.last_esc_t = Some(event.t);
                if busy {
                    ArbiterDecision::Interrupt
                } else {
                    ArbiterDecision::Ignore
                }
            }
            UserEventKind::KeyDown { escape: false }
            | UserEventKind::MouseDown
            | UserEventKind::Scroll => {
                if busy {
                    ArbiterDecision::Interrupt
                } else {
                    ArbiterDecision::Ignore
                }
            }
            UserEventKind::MouseMove => {
                if !busy {
                    return ArbiterDecision::Ignore;
                }
                self.move_times
                    .retain(|&ts| (event.t - ts) <= MOUSE_TAKEOVER_WINDOW_SECS);
                self.move_times.push(event.t);
                if self.move_times.len() >= MOUSE_TAKEOVER_COUNT {
                    self.move_times.clear();
                    ArbiterDecision::Interrupt
                } else {
                    ArbiterDecision::Ignore
                }
            }
            UserEventKind::KeyUp | UserEventKind::MouseUp => ArbiterDecision::Ignore,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_tagged_events_are_always_ignored() {
        let mut a = InputArbiter::new();
        let own_esc = UserEvent {
            kind: UserEventKind::KeyDown { escape: true },
            tag: EVENT_TAG,
            t: 1.0,
        };
        assert_eq!(a.observe(own_esc, true), ArbiterDecision::Ignore);
        assert_eq!(
            a.observe(UserEvent { t: 1.2, ..own_esc }, true),
            ArbiterDecision::Ignore
        );
        assert!(!a.killed);
    }

    #[test]
    fn esc_twice_within_one_second_triggers_kill_all() {
        let mut a = InputArbiter::new();
        let esc = |t| UserEvent {
            kind: UserEventKind::KeyDown { escape: true },
            tag: 0,
            t,
        };
        assert_eq!(a.observe(esc(0.0), false), ArbiterDecision::Ignore);
        assert_eq!(a.observe(esc(0.45), false), ArbiterDecision::KillAll);
        assert!(a.killed);
    }

    #[test]
    fn three_mouse_moves_in_250ms_trigger_interrupt_only_when_busy() {
        let mut a = InputArbiter::new();
        let mv = |t| UserEvent {
            kind: UserEventKind::MouseMove,
            tag: 0,
            t,
        };
        assert_eq!(a.observe(mv(0.0), false), ArbiterDecision::Ignore);
        assert_eq!(a.observe(mv(0.05), false), ArbiterDecision::Ignore);
        assert_eq!(a.observe(mv(0.1), false), ArbiterDecision::Ignore);

        assert_eq!(a.observe(mv(1.0), true), ArbiterDecision::Ignore);
        assert_eq!(a.observe(mv(1.05), true), ArbiterDecision::Ignore);
        assert_eq!(a.observe(mv(1.10), true), ArbiterDecision::Interrupt);
    }

    #[test]
    fn mode_guards_block_os_input_in_guide_and_dry_run() {
        assert!(!EngineMode::Guide.allows_send_input());
        assert!(!EngineMode::Guide.allows_uia_act());
        assert!(!EngineMode::DryRun.allows_send_input());
        assert!(!EngineMode::DryRun.allows_uia_act());
        assert!(!EngineMode::Background.allows_send_input());
        assert!(EngineMode::Background.allows_uia_act());
        assert!(EngineMode::Drive.allows_send_input());
        assert!(EngineMode::Drive.allows_uia_act());
    }

    #[test]
    fn pumped_distinguishes_error_from_message() {
        assert_eq!(pumped(1), Pumped::Message);
        assert_eq!(pumped(0), Pumped::Quit);
        assert_eq!(pumped(-1), Pumped::Failed);
    }
}
