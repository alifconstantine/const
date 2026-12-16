import type { TranslationDictionary } from "./types";

export const zh: TranslationDictionary = {
  login: {
    brandPrefix: "Const",
    brandProduct: "Translations",
    welcomeTitle: "欢迎使用 Const Translations",
    welcomeDesc:
      "使用您的 Const Account 登录，即可访问 Const Router 流式模型、同步账户偏好以及系统加密的本地 API 密钥保管库。",
    signInButton: "使用 Const Accounts 登录",
    waitingAuth: "正在等待 Const Accounts…",
    cancel: "取消",
    troubleManual: "遇到问题？手动粘贴令牌",
    pasteTokenLabel: "粘贴 Const Accounts 令牌",
    tokenPlaceholder: "输入会话令牌…",
    verify: "验证",
    localFirstBadge: "本地优先",
    switchAppearance: "切换外观",
    light: "浅色",
    dark: "深色",
    platformTag: "Const Platform",
    launchError: "无法启动 Const Accounts 登录流程。",
    invalidToken: "令牌格式无效。",
    artAlt: "Const Translations 海岸石拱桥插画",
  },
  sidebar: {
    ariaLabel: "Const Translations 侧边栏",
    navAriaLabel: "工作区导航",
    collapse: "收起侧边栏",
    sectionTranslate: "翻译",
    sectionWorkspace: "工作区",
    navText: "文本翻译",
    navLive: "同声传译",
    navConversation: "面对面翻译",
    navOverlay: "音频与屏幕 OCR",
    navHistory: "历史记录",
    navProviders: "服务商与密钥",
    navModels: "本地模型",
    fallbackAccountName: "Const Account",
    menuSettings: "设置",
    menuLanguage: "语言",
    menuTheme: "应用主题",
    themeSystem: "跟随系统",
    themeLight: "浅色",
    themeDark: "深色",
    menuZoom: "界面缩放",
    menuSwitchAccount: "切换账号",
    menuSignOut: "退出登录",
  },
  workspace: {
    expandSidebar: "展开侧边栏",
    sourceLabel: "源文本",
    targetLabel: "译文",
    autoDetect: "自动检测",
    targetSample: "印度尼西亚语 (ID)",
    sourcePlaceholder: "源文本输入区将在此处显示。",
    targetPlaceholder: "流式翻译结果将在此处显示。",
    views: {
      text: {
        title: "文本翻译",
        heading: "实时文本工作台",
        description:
          "支持多语言流式文本翻译、剪贴板快捷翻译、术语表约束与语音朗读。",
      },
      live: {
        title: "同声传译",
        heading: "实时语音同传画布",
        description:
          "标准 16 kHz 麦克风采集、多语种字幕以及跨 Gemini Live、OpenAI Realtime 与混合管线的实时语音输出。",
      },
      conversation: {
        title: "面对面翻译",
        heading: "双向轮替对话",
        description:
          "分栏双语对话界面，支持单会话轮次记录与双轨字幕导出。",
      },
      overlay: {
        title: "音频与屏幕 OCR",
        heading: "后台字幕与屏幕 OCR 替换",
        description:
          "系统音频内录与区域屏幕字幕实时识别替换，配合可穿透点击的悬浮字幕层。",
      },
      history: {
        title: "历史记录",
        heading: "暂无归档会话",
        description:
          "已完成的会话将保存在本地 SQLite 中，支持全文检索、音频定位与 SRT/VTT 导出。",
      },
      providers: {
        title: "服务商与密钥",
        heading: "Const Router 与 BYOK 密钥库",
        description:
          "通过 Const Account 直连 Const Router，并支持系统加密存储 Gemini、OpenAI、Grok、Deepgram、OpenRouter 与 ElevenLabs 密钥。",
      },
      models: {
        title: "本地模型",
        heading: "端侧模型包",
        description:
          "适用于离线与低延迟翻译的轻量级本地 STT 与 TTS 模型包（Silero VAD、Zipformer、SenseVoice、Piper、KittenTTS 与 Supertonic）。",
      },
    },
  },
};
