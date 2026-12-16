# Const Translations

**Const Translations** adalah aplikasi penerjemah real-time lokal-pertama di ekosistem Const Platform (Text Translation, Speech-to-Speech Simultaneous Interpreting, Background System Audio Captions, dan Screen OCR Subtitle Replace), dibangun dengan TypeScript + Electron + React + `@const/ui` dan terintegrasi dengan Const Accounts serta Const Router.

## Menjalankan dari source

```sh
pnpm install
pnpm --filter @const/translations-desktop dev
pnpm --filter @const/translations-desktop test
pnpm --filter @const/translations-desktop check-types
pnpm --filter @const/translations-desktop build
```

## Roadmap Bertahap

- **Milestone 1 (Aktif):** Shell desktop Electron, hardened loopback auth ke `accounts.const.web.id`, OS-encrypted `safeStorage` auth vault, halaman login split-screen, Studio Sidebar, dan Main Workspace shell.
- **Milestone 2:** Mode Text Translation (SSE streaming via Const Router & BYOK), Quick Translate shortcut/clipboard, dan TTS bridge.
- **Milestone 3:** Realtime Speech-to-Speech (Gemini Live, OpenAI Realtime, xAI Grok Voice, Deepgram) + parity Luna-Translator (segment cap, anti-flicker, dual-track SRT/VTT).
- **Milestone 4:** System Audio loopback + Floating bilingual click-through overlay + Screen OCR subtitle replace.
- **Milestone 5:** Local Download & Play AI (`sherpa-onnx-node`: Silero VAD, Zipformer/SenseVoice, Piper/KittenTTS 2 Mini/Supertonic) + Const Hybrid mode.
- **Milestone 6:** OBS `/overlay`, 1-to-N QR rooms, Web app (`apps/translations/web`), dan Mobile (`apps/translations/mobile` via Capacitor 8).
