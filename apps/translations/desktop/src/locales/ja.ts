import type { TranslationDictionary } from "./types";

export const ja: TranslationDictionary = {
  login: {
    brandPrefix: "Const",
    brandProduct: "Translations",
    welcomeTitle: "Const Translations へようこそ",
    welcomeDesc:
      "Const Account でサインインして、Const Router のストリーミングモデル、同期された設定、OS キーチェーンで保護されたローカル API キー管理をご利用ください。",
    signInButton: "Const Accounts でサインイン",
    waitingAuth: "Const Accounts の認証を待機中…",
    cancel: "キャンセル",
    troubleManual: "うまくいかない場合はトークンを手動で貼り付け",
    pasteTokenLabel: "Const Accounts トークンを貼り付け",
    tokenPlaceholder: "セッショントークンを入力…",
    verify: "確認",
    localFirstBadge: "ローカル優先",
    switchAppearance: "外観を切り替え",
    light: "ライト",
    dark: "ダーク",
    platformTag: "Const Platform",
    launchError: "Const Accounts のサインインを開始できませんでした。",
    invalidToken: "トークンの形式が無効です。",
    artAlt: "Const Translations 沿岸の石造りアーチ橋のアートワーク",
  },
  sidebar: {
    ariaLabel: "Const Translations サイドバー",
    navAriaLabel: "ワークスペースナビゲーション",
    collapse: "サイドバーを閉じる",
    sectionTranslate: "翻訳",
    sectionWorkspace: "ワークスペース",
    navText: "テキスト翻訳",
    navLive: "同時通訳",
    navConversation: "対面通訳",
    navOverlay: "音声・画面 OCR",
    navHistory: "履歴",
    navProviders: "プロバイダーとキー",
    navModels: "ローカルモデル",
    fallbackAccountName: "Const Account",
    menuSettings: "設定",
    menuLanguage: "言語",
    menuTheme: "アプリテーマ",
    themeSystem: "システム",
    themeLight: "ライト",
    themeDark: "ダーク",
    menuZoom: "画面ズーム",
    menuSwitchAccount: "アカウントを切り替え",
    menuSignOut: "サインアウト",
  },
  workspace: {
    expandSidebar: "サイドバーを開く",
    sourceLabel: "原文",
    targetLabel: "訳文",
    autoDetect: "自動検出",
    targetSample: "インドネシア語 (ID)",
    sourcePlaceholder: "ここに原文入力エリアが表示されます。",
    targetPlaceholder: "ここにストリーミング翻訳結果が表示されます。",
    views: {
      text: {
        title: "テキスト翻訳",
        heading: "リアルタイムテキスト翻訳",
        description:
          "ストリーミング多言語テキスト翻訳、クリップボードクイック翻訳、用語集適用、音声再生に対応します。",
      },
      live: {
        title: "同時通訳",
        heading: "リアルタイム音声通訳",
        description:
          "16 kHz マイク入力、マルチターゲット字幕、Gemini Live / OpenAI Realtime / ハイブリッド構成での音声出力を提供します。",
      },
      conversation: {
        title: "対面通訳",
        heading: "双方向ターン制通訳",
        description:
          "単一セッションでのターン追跡と2トラック字幕エクスポートを備えた分割パネル会話ビュー。",
      },
      overlay: {
        title: "音声・画面 OCR",
        heading: "システム音声字幕と画面 OCR 置換",
        description:
          "システム音声ループバックと領域監視によるクリック透過フローティング字幕オーバーレイ。",
      },
      history: {
        title: "履歴",
        heading: "保存されたセッションはまだありません",
        description:
          "完了したセッションは全文検索・音声シーク・SRT/VTT エクスポート対応でローカル SQLite に保存されます。",
      },
      providers: {
        title: "プロバイダーとキー",
        heading: "Const Router と BYOK ボールト",
        description:
          "Const Account で Const Router に接続し、Gemini・OpenAI・Grok・Deepgram・OpenRouter・ElevenLabs のキーを OS 暗号化で管理します。",
      },
      models: {
        title: "ローカルモデル",
        heading: "オンデバイスモデルパック",
        description:
          "オフライン・低遅延翻訳向けの軽量ローカル STT/TTS パック (Silero VAD、Zipformer、SenseVoice、Piper、KittenTTS、Supertonic)。",
      },
    },
  },
};
