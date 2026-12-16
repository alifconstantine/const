import type { TranslationDictionary } from "./types";

export const id: TranslationDictionary = {
  login: {
    brandPrefix: "Const",
    brandProduct: "Translations",
    welcomeTitle: "Selamat datang di Const Translations",
    welcomeDesc:
      "Masuk dengan Const Account Anda untuk mengakses model streaming Const Router, preferensi akun tersinkronisasi, dan brankas kunci API lokal terenkripsi.",
    signInButton: "Masuk dengan Const Accounts",
    waitingAuth: "Menunggu Const Accounts…",
    cancel: "Batal",
    troubleManual: "Mengalami kendala? Tempel token secara manual",
    pasteTokenLabel: "Tempel token Const Accounts",
    tokenPlaceholder: "Masukkan token sesi…",
    verify: "Verifikasi",
    localFirstBadge: "Lokal-Utama",
    switchAppearance: "Ganti tampilan",
    light: "Terang",
    dark: "Gelap",
    platformTag: "Const Platform",
    launchError: "Tidak dapat membuka halaman masuk Const Accounts.",
    invalidToken: "Format token tidak valid.",
    artAlt: "Karya seni jembatan lengkung batu pesisir Const Translations",
  },
  sidebar: {
    ariaLabel: "Bilah samping Const Translations",
    navAriaLabel: "Navigasi ruang kerja",
    collapse: "Ciutkan bilah samping",
    sectionTranslate: "Terjemahan",
    sectionWorkspace: "Ruang Kerja",
    navText: "Terjemahan Teks",
    navLive: "Interpretasi Langsung",
    navConversation: "Tatap Muka",
    navOverlay: "Audio & OCR Layar",
    navHistory: "Riwayat",
    navProviders: "Penyedia & Kunci",
    navModels: "Model Lokal",
    fallbackAccountName: "Const Account",
    menuSettings: "Pengaturan",
    menuLanguage: "Bahasa",
    menuTheme: "Tema aplikasi",
    themeSystem: "Sistem",
    themeLight: "Terang",
    themeDark: "Gelap",
    menuZoom: "Pembesaran antarmuka",
    menuSwitchAccount: "Ganti akun",
    menuSignOut: "Keluar",
  },
  workspace: {
    expandSidebar: "Bentangkan bilah samping",
    sourceLabel: "Sumber",
    targetLabel: "Target",
    autoDetect: "Deteksi Otomatis",
    targetSample: "Indonesia (ID)",
    sourcePlaceholder: "Area input teks sumber akan tampil di sini.",
    targetPlaceholder: "Hasil terjemahan streaming akan tampil di sini.",
    views: {
      text: {
        title: "Terjemahan Teks",
        heading: "Meja kerja teks real-time",
        description:
          "Terjemahan teks multibahasa secara streaming, terjemahan cepat papan klip, glosarium istilah, dan pemutaran suara.",
      },
      live: {
        title: "Interpretasi Langsung",
        heading: "Kanvas suara simultan",
        description:
          "Penangkapan mikrofon 16 kHz kanonik, takarir multi-bahasa, dan keluaran suara real-time melalui Gemini Live, OpenAI Realtime, dan pipeline hibrida.",
      },
      conversation: {
        title: "Tatap Muka",
        heading: "Percakapan dua arah",
        description:
          "Percakapan dwibahasa panel terbagi dengan pelacakan giliran satu sesi dan ekspor takarir dua jalur.",
      },
      overlay: {
        title: "Audio & OCR Layar",
        heading: "Takarir latar dan pengganti OCR",
        description:
          "Loopback audio sistem dan penggantian takarir area layar dengan overlay mengambang tembus klik.",
      },
      history: {
        title: "Riwayat",
        heading: "Belum ada sesi tersimpan",
        description:
          "Sesi yang selesai disimpan secara lokal di SQLite dengan pencarian teks penuh, lompatan audio, dan ekspor SRT/VTT.",
      },
      providers: {
        title: "Penyedia & Kunci",
        heading: "Const Router dan brankas BYOK",
        description:
          "Const Account Anda terhubung ke Const Router bersama slot BYOK terenkripsi OS untuk Gemini, OpenAI, Grok, Deepgram, OpenRouter, dan ElevenLabs.",
      },
      models: {
        title: "Model Lokal",
        heading: "Paket model di perangkat",
        description:
          "Paket STT dan TTS lokal yang ringan (Silero VAD, Zipformer, SenseVoice, Piper, KittenTTS, dan Supertonic) untuk terjemahan offline dan latensi rendah.",
      },
    },
  },
};
