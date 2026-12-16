export type SupportedLanguage = "en" | "id" | "ja" | "zh" | "es";

export interface TranslationDictionary {
  login: {
    brandPrefix: string;
    brandProduct: string;
    welcomeTitle: string;
    welcomeDesc: string;
    signInButton: string;
    waitingAuth: string;
    cancel: string;
    troubleManual: string;
    pasteTokenLabel: string;
    tokenPlaceholder: string;
    verify: string;
    localFirstBadge: string;
    switchAppearance: string;
    light: string;
    dark: string;
    platformTag: string;
    launchError: string;
    invalidToken: string;
    artAlt: string;
  };
  sidebar: {
    ariaLabel: string;
    navAriaLabel: string;
    collapse: string;
    sectionTranslate: string;
    sectionWorkspace: string;
    navText: string;
    navLive: string;
    navConversation: string;
    navOverlay: string;
    navHistory: string;
    navProviders: string;
    navModels: string;
    fallbackAccountName: string;
    menuSettings: string;
    menuLanguage: string;
    menuTheme: string;
    themeSystem: string;
    themeLight: string;
    themeDark: string;
    menuZoom: string;
    menuSwitchAccount: string;
    menuSignOut: string;
  };
  workspace: {
    expandSidebar: string;
    sourceLabel: string;
    targetLabel: string;
    autoDetect: string;
    targetSample: string;
    sourcePlaceholder: string;
    targetPlaceholder: string;
    views: {
      text: { title: string; heading: string; description: string };
      live: { title: string; heading: string; description: string };
      conversation: { title: string; heading: string; description: string };
      overlay: { title: string; heading: string; description: string };
      history: { title: string; heading: string; description: string };
      providers: { title: string; heading: string; description: string };
      models: { title: string; heading: string; description: string };
    };
  };
}
