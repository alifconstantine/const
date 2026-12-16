import type { TranslationDictionary } from "./types";

export const en: TranslationDictionary = {
  login: {
    brandPrefix: "Const",
    brandProduct: "Translations",
    welcomeTitle: "Welcome to Const Translations",
    welcomeDesc:
      "Sign in with your Const Account to access Const Router streaming models, synchronized account preferences, and encrypted local API key storage.",
    signInButton: "Sign in with Const Accounts",
    waitingAuth: "Waiting for Const Accounts…",
    cancel: "Cancel",
    troubleManual: "Having trouble? Paste token manually",
    pasteTokenLabel: "Paste Const Accounts token",
    tokenPlaceholder: "Enter session token…",
    verify: "Verify",
    localFirstBadge: "Local-First",
    switchAppearance: "Switch appearance",
    light: "Light",
    dark: "Dark",
    platformTag: "Const Platform",
    launchError: "Unable to launch Const Accounts sign-in.",
    invalidToken: "Invalid token format.",
    artAlt: "Const Translations coastal stone arch bridge artwork",
  },
  sidebar: {
    ariaLabel: "Const Translations sidebar",
    navAriaLabel: "Workspace navigation",
    collapse: "Collapse sidebar",
    sectionTranslate: "Translate",
    sectionWorkspace: "Workspace",
    navText: "Text Translation",
    navLive: "Live Interpreting",
    navConversation: "Face-to-Face",
    navOverlay: "Audio & Screen OCR",
    navHistory: "History",
    navProviders: "Providers & Keys",
    navModels: "Local Models",
    fallbackAccountName: "Const Account",
    menuSettings: "Settings",
    menuLanguage: "Language",
    menuTheme: "App theme",
    themeSystem: "System",
    themeLight: "Light",
    themeDark: "Dark",
    menuZoom: "Interface zoom",
    menuSwitchAccount: "Switch account",
    menuSignOut: "Sign out",
  },
  workspace: {
    expandSidebar: "Expand sidebar",
    sourceLabel: "Source",
    targetLabel: "Target",
    autoDetect: "Auto Detect",
    targetSample: "Indonesian (ID)",
    sourcePlaceholder: "Source text input will appear here.",
    targetPlaceholder: "Translated output will stream here.",
    views: {
      text: {
        title: "Text Translation",
        heading: "Real-time text workbench",
        description:
          "Streaming multilingual text translation, clipboard quick-translate, glossary enforcement, and speech playback.",
      },
      live: {
        title: "Live Interpreting",
        heading: "Simultaneous voice canvas",
        description:
          "Canonical 16 kHz microphone capture, multi-target captions, and real-time speech output across Gemini Live, OpenAI Realtime, and hybrid pipelines.",
      },
      conversation: {
        title: "Face-to-Face",
        heading: "Two-way turn-taking",
        description:
          "Split-panel bilingual conversation with single-session turn tracking and dual-track subtitle export.",
      },
      overlay: {
        title: "Audio & Screen OCR",
        heading: "Background captions and OCR replace",
        description:
          "System audio loopback and region-watched screen subtitle replacement with click-through floating overlays.",
      },
      history: {
        title: "History",
        heading: "No archived sessions yet",
        description:
          "Completed sessions are stored locally in SQLite with full-text search, audio seek, and SRT/VTT export.",
      },
      providers: {
        title: "Providers & Keys",
        heading: "Const Router and BYOK vault",
        description:
          "Your Const Account connects to Const Router alongside OS-encrypted BYOK slots for Gemini, OpenAI, Grok, Deepgram, OpenRouter, and ElevenLabs.",
      },
      models: {
        title: "Local Models",
        heading: "On-device model packs",
        description:
          "Lightweight local STT and TTS packs (Silero VAD, Zipformer, SenseVoice, Piper, KittenTTS, and Supertonic) for offline and low-latency translation.",
      },
    },
  },
};
