import type { TranslationDictionary } from "./types";

export const es: TranslationDictionary = {
  login: {
    brandPrefix: "Const",
    brandProduct: "Translations",
    welcomeTitle: "Bienvenido a Const Translations",
    welcomeDesc:
      "Inicia sesión con tu Const Account para usar modelos en streaming de Const Router, preferencias sincronizadas y bóveda local cifrada para claves API.",
    signInButton: "Iniciar sesión con Const Accounts",
    waitingAuth: "Esperando a Const Accounts…",
    cancel: "Cancelar",
    troubleManual: "¿Problemas? Pegar token manualmente",
    pasteTokenLabel: "Pegar token de Const Accounts",
    tokenPlaceholder: "Introduce el token de sesión…",
    verify: "Verificar",
    localFirstBadge: "Local-First",
    switchAppearance: "Cambiar apariencia",
    light: "Claro",
    dark: "Oscuro",
    platformTag: "Const Platform",
    launchError: "No se pudo iniciar el acceso con Const Accounts.",
    invalidToken: "Formato de token no válido.",
    artAlt: "Ilustración de puente costero en arco de piedra de Const Translations",
  },
  sidebar: {
    ariaLabel: "Barra lateral de Const Translations",
    navAriaLabel: "Navegación del espacio de trabajo",
    collapse: "Contraer barra lateral",
    sectionTranslate: "Traducir",
    sectionWorkspace: "Espacio de trabajo",
    navText: "Traducción de texto",
    navLive: "Interpretación en vivo",
    navConversation: "Cara a cara",
    navOverlay: "Audio y OCR en pantalla",
    navHistory: "Historial",
    navProviders: "Proveedores y claves",
    navModels: "Modelos locales",
    fallbackAccountName: "Const Account",
    menuSettings: "Ajustes",
    menuLanguage: "Idioma",
    menuTheme: "Tema de la aplicación",
    themeSystem: "Sistema",
    themeLight: "Claro",
    themeDark: "Oscuro",
    menuZoom: "Zoom de interfaz",
    menuSwitchAccount: "Cambiar de cuenta",
    menuSignOut: "Cerrar sesión",
  },
  workspace: {
    expandSidebar: "Expandir barra lateral",
    sourceLabel: "Origen",
    targetLabel: "Destino",
    autoDetect: "Detección automática",
    targetSample: "Indonesio (ID)",
    sourcePlaceholder: "La entrada de texto de origen aparecerá aquí.",
    targetPlaceholder: "La traducción en streaming aparecerá aquí.",
    views: {
      text: {
        title: "Traducción de texto",
        heading: "Mesa de trabajo de texto en tiempo real",
        description:
          "Traducción multilingüe en streaming, traducción rápida del portapapeles, glosario y lectura en voz alta.",
      },
      live: {
        title: "Interpretación en vivo",
        heading: "Lienzo de voz simultánea",
        description:
          "Captura de micrófono canónica a 16 kHz, subtítulos multilingües y salida de voz en tiempo real con Gemini Live, OpenAI Realtime y flujos híbridos.",
      },
      conversation: {
        title: "Cara a cara",
        heading: "Turnos bidireccionales",
        description:
          "Conversación bilingüe en panel dividido con seguimiento de turnos y exportación de subtítulos de doble pista.",
      },
      overlay: {
        title: "Audio y OCR en pantalla",
        heading: "Subtítulos de sistema y reemplazo OCR",
        description:
          "Captura loopback de audio del sistema y reemplazo OCR por región con capas flotantes transparentes al clic.",
      },
      history: {
        title: "Historial",
        heading: "Aún no hay sesiones archivadas",
        description:
          "Las sesiones finalizadas se guardan localmente en SQLite con búsqueda de texto completo, salto de audio y exportación SRT/VTT.",
      },
      providers: {
        title: "Proveedores y claves",
        heading: "Const Router y bóveda BYOK",
        description:
          "Tu Const Account se conecta a Const Router junto con ranuras BYOK cifradas por el sistema para Gemini, OpenAI, Grok, Deepgram, OpenRouter y ElevenLabs.",
      },
      models: {
        title: "Modelos locales",
        heading: "Paquetes de modelos en dispositivo",
        description:
          "Paquetes ligeros de STT y TTS locales (Silero VAD, Zipformer, SenseVoice, Piper, KittenTTS y Supertonic) para traducción sin conexión.",
      },
    },
  },
};
