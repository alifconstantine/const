# ConstDive

Standalone desktop Notch (Dynamic Island), Multi-Agent CLI Hub, and upcoming Skydive Computer Use assistant for Windows and Const Platform.

## Structure

- `apps/constdive/desktop` — Electron + React + Tailwind + native Windows Rust sensor daemon (`win-notch-sensors`)
- Connects optionally over local IPC (`~/.const/harness/bridge.json`) to Const Harness when running.
- Const Account sign-in is optional; local CLI agents (`claude`, `codex`, `omp`, `opencode`, `gemini`) can be detected, installed, and authenticated independently.
