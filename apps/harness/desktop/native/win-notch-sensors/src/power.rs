use crate::protocol::PowerPayload;

const AC_LINE_ONLINE: u8 = 1;
const BATTERY_FLAG_CHARGING: u8 = 8;
const BATTERY_FLAG_NO_BATTERY: u8 = 128;
const BATTERY_FLAG_UNKNOWN: u8 = 255;
const LOW_BATTERY_THRESHOLD: u8 = 20;
const LOW_BATTERY_RESET_HYSTERESIS: u8 = 22;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PowerState {
    pub present: bool,
    pub percent: u8,
    pub charging: bool,
    pub ac_online: bool,
    pub energy_saver: bool,
    pub remaining_secs: Option<u32>,
}

pub struct PowerWatcher {
    last_state: PowerState,
    low_notified: bool,
}

impl Default for PowerWatcher {
    fn default() -> Self {
        Self::new()
    }
}

impl PowerWatcher {
    pub fn new() -> Self {
        let initial = read_power_state();
        let low_notified = initial.present
            && !initial.ac_online
            && !initial.charging
            && initial.percent <= LOW_BATTERY_THRESHOLD;
        Self {
            last_state: initial,
            low_notified,
        }
    }

    pub fn current(&self) -> PowerPayload {
        to_payload(self.last_state, None)
    }

    pub fn poll(&mut self, force: bool) -> Option<PowerPayload> {
        let current = read_power_state();
        let prev = self.last_state;
        let transition = detect_transition(prev, current, &mut self.low_notified);
        let changed = current != prev || transition.is_some();
        self.last_state = current;

        if force || changed {
            Some(to_payload(current, transition))
        } else {
            None
        }
    }
}

fn to_payload(state: PowerState, transition: Option<&'static str>) -> PowerPayload {
    PowerPayload {
        present: state.present,
        percent: state.percent,
        charging: state.charging,
        ac_online: state.ac_online,
        energy_saver: state.energy_saver,
        remaining_secs: state.remaining_secs,
        transition: transition.map(str::to_string),
    }
}

pub fn detect_transition(
    prev: PowerState,
    curr: PowerState,
    low_notified: &mut bool,
) -> Option<&'static str> {
    if !curr.present {
        *low_notified = false;
        return None;
    }

    if curr.ac_online || curr.charging || curr.percent >= LOW_BATTERY_RESET_HYSTERESIS {
        *low_notified = false;
    }

    if prev.present && (prev.ac_online != curr.ac_online || prev.charging != curr.charging) {
        if curr.ac_online || curr.charging {
            return Some("plugged");
        }
        return Some("unplugged");
    }

    if !curr.ac_online && !curr.charging && curr.percent <= LOW_BATTERY_THRESHOLD && !*low_notified
    {
        *low_notified = true;
        return Some("low_battery");
    }

    None
}

#[cfg(windows)]
fn read_power_state() -> PowerState {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};

    let mut status = SYSTEM_POWER_STATUS::default();
    if unsafe { GetSystemPowerStatus(&mut status) }.is_err() {
        return PowerState::default();
    }
    parse_raw_power(
        status.ACLineStatus,
        status.BatteryFlag,
        status.BatteryLifePercent,
        status.SystemStatusFlag,
        status.BatteryLifeTime,
    )
}

#[cfg(not(windows))]
fn read_power_state() -> PowerState {
    PowerState::default()
}

pub fn parse_raw_power(
    ac_line_status: u8,
    battery_flag: u8,
    battery_life_percent: u8,
    system_status_flag: u8,
    battery_life_time: u32,
) -> PowerState {
    let flag_unknown = battery_flag == BATTERY_FLAG_UNKNOWN;
    let no_battery = !flag_unknown && (battery_flag & BATTERY_FLAG_NO_BATTERY) != 0;
    let percent_valid = battery_life_percent <= 100;
    let present = !no_battery && (!flag_unknown || percent_valid);

    let ac_online = ac_line_status == AC_LINE_ONLINE;
    let charging = present && !flag_unknown && (battery_flag & BATTERY_FLAG_CHARGING) != 0;
    let percent = if present && percent_valid {
        battery_life_percent
    } else {
        0
    };
    let energy_saver = system_status_flag == 1;
    let remaining_secs = if present && !ac_online && battery_life_time != u32::MAX {
        Some(battery_life_time)
    } else {
        None
    };

    PowerState {
        present,
        percent,
        charging,
        ac_online,
        energy_saver,
        remaining_secs,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_power_and_detects_transitions_with_hysteresis() {
        let disch = parse_raw_power(0, 1, 25, 0, 3600);
        assert!(disch.present);
        assert_eq!(disch.percent, 25);
        assert!(!disch.charging);

        let mut low = false;
        assert_eq!(detect_transition(disch, disch, &mut low), None);

        let plugged = parse_raw_power(1, BATTERY_FLAG_CHARGING | 1, 25, 0, u32::MAX);
        assert_eq!(detect_transition(disch, plugged, &mut low), Some("plugged"));
        assert_eq!(
            detect_transition(plugged, disch, &mut low),
            Some("unplugged")
        );

        let at_20 = parse_raw_power(0, 1, 20, 0, 1800);
        assert_eq!(
            detect_transition(disch, at_20, &mut low),
            Some("low_battery")
        );
        assert!(low);
        let at_19 = parse_raw_power(0, 1, 19, 0, 1700);
        assert_eq!(detect_transition(at_20, at_19, &mut low), None);
    }
}
