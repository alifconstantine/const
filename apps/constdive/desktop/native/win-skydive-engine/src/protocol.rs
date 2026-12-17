use serde::{Deserialize, Serialize};
use crate::safety::EngineMode;

#[derive(Debug, Deserialize)]
pub struct EngineRequest {
    pub id: u64,
    #[serde(flatten)]
    pub cmd: EngineCommand,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "snake_case")]
pub enum EngineCommand {
    Ping,
    SetMode {
        mode: EngineMode,
    },
    ListMonitors,
    ListWindows,
    ActiveTarget {
        #[serde(default)]
        exclude_pid: Option<u32>,
        #[serde(default)]
        private_pid: Option<u32>,
    },
    Capture {
        #[serde(default = "default_display")]
        display: u32,
        #[serde(default)]
        max_width: Option<u32>,
        #[serde(default)]
        quality: Option<f32>,
        #[serde(default)]
        force: bool,
        #[serde(default)]
        private_pid: Option<u32>,
    },
    UiaSnapshot {
        #[serde(default)]
        max_nodes: Option<usize>,
        #[serde(default)]
        include_values: bool,
        #[serde(default)]
        private_pid: Option<u32>,
        #[serde(default)]
        exclude_pid: Option<u32>,
        #[serde(default)]
        target_hwnd: Option<isize>,
    },
    UiaAct {
        handle: usize,
        action: String,
        #[serde(default)]
        text: Option<String>,
    },
    Input {
        steps: Vec<InputStep>,
    },
    ArmHooks {
        enabled: bool,
        #[serde(default)]
        busy: bool,
    },
    ReleaseAll,
    Quit,
}

fn default_display() -> u32 {
    1
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum InputStep {
    Move {
        x: i32,
        y: i32,
    },
    Click {
        x: i32,
        y: i32,
        #[serde(default)]
        button: Option<String>,
        #[serde(default)]
        count: Option<u8>,
    },
    Drag {
        x1: i32,
        y1: i32,
        x2: i32,
        y2: i32,
    },
    Stroke {
        points: Vec<[i32; 2]>,
        #[serde(default)]
        button: Option<String>,
        #[serde(default)]
        step_px: Option<f32>,
        #[serde(default)]
        step_ms: Option<u64>,
    },
    Scroll {
        x: i32,
        y: i32,
        #[serde(default)]
        dx: i32,
        #[serde(default)]
        dy: i32,
    },
    Type {
        text: String,
        #[serde(default)]
        pacing_ms: Option<u64>,
    },
    Key {
        key: String,
        #[serde(default)]
        modifiers: Vec<String>,
    },
    FocusWindow {
        hwnd: isize,
    },
    Wait {
        ms: u64,
    },
}

#[derive(Debug, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EngineMessage {
    Ready {
        version: String,
        platform: &'static str,
    },
    Response {
        id: u64,
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        result: Option<serde_json::Value>,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    HookEvent {
        kind: &'static str,
        reason: &'static str,
    },
}

#[derive(Debug, Clone, Serialize)]
pub struct MonitorInfo {
    pub id: u32,
    pub primary: bool,
    pub rect: [i32; 4],
}

#[derive(Debug, Clone, Serialize)]
pub struct WindowEntry {
    pub hwnd: isize,
    pub pid: u32,
    pub start_time: u64,
    pub title: String,
    pub class_name: String,
    pub process_name: String,
    pub rect: [i32; 4],
}

#[derive(Debug, Serialize)]
pub struct CaptureOutput {
    pub changed: bool,
    pub width: u32,
    pub height: u32,
    pub mad: f32,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub changed_rect: Option<[u32; 4]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub jpeg_base64: Option<String>,
    pub capture_ms: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct UiaElementOutput {
    pub handle: usize,
    pub role: String,
    pub name: String,
    pub automation_id: String,
    pub rect: [i32; 4],
    pub enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub value: Option<String>,
    pub patterns: Vec<&'static str>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ndjson_commands() {
        let req: EngineRequest =
            serde_json::from_str(r#"{"id":7,"cmd":"capture","display":1,"force":true}"#)
                .expect("capture parse");
        assert_eq!(req.id, 7);
        assert!(matches!(
            req.cmd,
            EngineCommand::Capture {
                display: 1,
                force: true,
                ..
            }
        ));

        let input_req: EngineRequest = serde_json::from_str(
            r#"{"id":8,"cmd":"input","steps":[{"type":"click","x":120,"y":240},{"type":"key","key":"c","modifiers":["ctrl"]}]}"#,
        )
        .expect("input parse");
        assert_eq!(input_req.id, 8);

        let stroke_req: EngineRequest = serde_json::from_str(
            r#"{"id":9,"cmd":"input","steps":[{"type":"stroke","points":[[10,20],[100,20],[100,80]],"step_px":4,"step_ms":5}]}"#,
        )
        .expect("stroke parse");
        assert_eq!(stroke_req.id, 9);
    }
}
