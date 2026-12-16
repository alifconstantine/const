import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cn,
} from "@const/ui";
import { toast } from "sonner";
import {
  ArrowLeftRight,
  BookmarkCheck,
  BookOpen,
  Check,
  ChevronDown,
  ClipboardPaste,
  Columns2,
  Copy,
  Loader2,
  Play,
  RotateCcw,
  Rows2,
  Settings,
  Square,
  Volume2,
  X,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import {
  TARGET_TRANSLATION_LANGUAGES,
  TRANSLATION_LANGUAGES,
  getLanguageBcp47,
} from "../lib/languages";
import {
  abortTextTranslation,
  saveTranslationHistory,
  setActiveProvider,
  speakTranslatedText,
  startTextTranslation,
  subscribeTranslateEvents,
  updateProviderPreferences,
} from "../lib/desktop-client";
import type {
  ProviderId,
  ProvidersStateSnapshot,
  TranslationHistoryEntry,
  TranslationLayout,
  TranslationTone,
} from "../vite-env";
import { ProviderIcon } from "./provider-icon";

interface TextTranslationViewProps {
  providersState: ProvidersStateSnapshot | null;
  onProvidersStateChanged: (next: ProvidersStateSnapshot) => void;
  onOpenProviders: () => void;
  loadedEntry?: TranslationHistoryEntry | null;
  onConsumeLoadedEntry?: () => void;
}

const TONE_OPTIONS: readonly TranslationTone[] = ["natural", "formal", "casual", "technical"];
const TTS_SPEEDS = [0.75, 1, 1.25, 1.5] as const;

export function TextTranslationView({
  providersState,
  onProvidersStateChanged,
  onOpenProviders,
  loadedEntry,
  onConsumeLoadedEntry,
}: TextTranslationViewProps) {
  const { t } = useI18n();

  const prefs = providersState?.preferences;
  const [layout, setLayout] = useState<TranslationLayout>(prefs?.layout ?? "side-by-side");
  const [sourceLang, setSourceLang] = useState<string>(prefs?.defaultSourceLang ?? "auto");
  const [targetLang, setTargetLang] = useState<string>(prefs?.defaultTargetLang ?? "id");
  const [tone, setTone] = useState<TranslationTone>(prefs?.defaultTone ?? "natural");
  const [autoTranslate, setAutoTranslate] = useState<boolean>(prefs?.autoTranslate ?? true);
  const [useGlossary, setUseGlossary] = useState<boolean>(true);

  const [sourceText, setSourceText] = useState("");
  const [translatedText, setTranslatedText] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedFlag, setSavedFlag] = useState(false);

  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsSpeed, setTtsSpeed] = useState<number>(prefs?.ttsSpeed ?? 1);

  const activeRequestIdRef = useRef<string | null>(null);
  const skipNextAutoRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const sourceRef = useRef(sourceText);
  const sourceLangRef = useRef(sourceLang);
  const targetLangRef = useRef(targetLang);
  const toneRef = useRef(tone);

  sourceRef.current = sourceText;
  sourceLangRef.current = sourceLang;
  targetLangRef.current = targetLang;
  toneRef.current = tone;

  // Sync when preferences change in Providers & Keys settings
  useEffect(() => {
    if (!prefs) return;
    setLayout(prefs.layout);
    setTtsSpeed(prefs.ttsSpeed);
  }, [prefs]);

  // Apply history entry when user opens one from History view
  useEffect(() => {
    if (!loadedEntry) return;
    skipNextAutoRef.current = true;
    void abortTextTranslation();
    activeRequestIdRef.current = null;
    setIsStreaming(false);
    setErrorMessage(null);
    setSourceText(loadedEntry.sourceText);
    setTranslatedText(loadedEntry.translatedText);
    setSourceLang(loadedEntry.sourceLang);
    setTargetLang(loadedEntry.targetLang);
    setTone(loadedEntry.tone);
    setLastLatencyMs(loadedEntry.latencyMs || null);
    setSavedFlag(true);
    onConsumeLoadedEntry?.();
  }, [loadedEntry, onConsumeLoadedEntry]);

  const translationProviders = useMemo(
    () => (providersState?.providers ?? []).filter((p) => p.category === "translation"),
    [providersState],
  );

  const activeProvider = useMemo(
    () =>
      translationProviders.find((p) => p.id === providersState?.activeProviderId) ??
      translationProviders[0] ??
      null,
    [translationProviders, providersState?.activeProviderId],
  );

  const configuredProviders = useMemo(
    () => translationProviders.filter((p) => p.configured),
    [translationProviders],
  );

  const glossaryCount = providersState?.glossary.length ?? 0;

  // Subscribe to streaming translation events from Electron main process
  useEffect(() => {
    return subscribeTranslateEvents((event) => {
      if (event.requestId !== activeRequestIdRef.current) return;

      if (event.type === "delta") {
        setTranslatedText((prev) => prev + event.delta);
        return;
      }

      if (event.type === "done") {
        activeRequestIdRef.current = null;
        setIsStreaming(false);
        setTranslatedText(event.fullText);
        setLastLatencyMs(event.latencyMs);
        setErrorMessage(null);
        if (event.fullText.trim()) {
          void saveTranslationHistory({
            sourceText: sourceRef.current,
            translatedText: event.fullText,
            sourceLang: sourceLangRef.current,
            targetLang: targetLangRef.current,
            tone: toneRef.current,
            providerId: event.providerId,
            model: event.model,
            latencyMs: event.latencyMs,
          }).then((res) => {
            if (res.ok) setSavedFlag(true);
          });
        }
        return;
      }

      if (event.type === "error") {
        activeRequestIdRef.current = null;
        setIsStreaming(false);
        setErrorMessage(event.error);
        return;
      }

      if (event.type === "aborted") {
        if (event.requestId === activeRequestIdRef.current) {
          activeRequestIdRef.current = null;
          setIsStreaming(false);
        }
      }
    });
  }, []);

  // Cleanup audio and in-flight streams on unmount
  useEffect(() => {
    return () => {
      void abortTextTranslation();
      audioRef.current?.pause();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const runTranslation = useCallback(
    async (textToTranslate: string) => {
      const clean = textToTranslate.trim();
      if (!clean) {
        await abortTextTranslation();
        activeRequestIdRef.current = null;
        setIsStreaming(false);
        setTranslatedText("");
        setErrorMessage(null);
        setLastLatencyMs(null);
        setSavedFlag(false);
        return;
      }

      if (activeProvider && !activeProvider.configured) {
        setErrorMessage(t.textView.noProviderReady);
        return;
      }

      const requestId =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random()}`;

      activeRequestIdRef.current = requestId;
      setIsStreaming(true);
      setTranslatedText("");
      setErrorMessage(null);
      setLastLatencyMs(null);
      setSavedFlag(false);

      const res = await startTextTranslation({
        requestId,
        text: textToTranslate,
        sourceLang,
        targetLang,
        tone,
        useGlossary: useGlossary && glossaryCount > 0,
        providerId: providersState?.activeProviderId,
        model: providersState?.activeModel,
      });

      if (!res.ok) {
        activeRequestIdRef.current = null;
        setIsStreaming(false);
        setErrorMessage(res.error ?? "Unable to start translation.");
      }
    },
    [
      activeProvider,
      glossaryCount,
      providersState?.activeModel,
      providersState?.activeProviderId,
      sourceLang,
      targetLang,
      tone,
      useGlossary,
      t.textView.noProviderReady,
    ],
  );

  // Debounced auto-translation when typing or switching translation parameters
  useEffect(() => {
    if (skipNextAutoRef.current) {
      skipNextAutoRef.current = false;
      return;
    }
    if (!autoTranslate) return;

    if (!sourceText.trim()) {
      void abortTextTranslation();
      activeRequestIdRef.current = null;
      setIsStreaming(false);
      setTranslatedText("");
      setErrorMessage(null);
      setLastLatencyMs(null);
      setSavedFlag(false);
      return;
    }

    const timer = setTimeout(() => {
      void runTranslation(sourceText);
    }, 350);

    return () => clearTimeout(timer);
  }, [sourceText, sourceLang, targetLang, tone, useGlossary, autoTranslate, runTranslation]);

  async function handleLayoutChange(nextLayout: TranslationLayout) {
    setLayout(nextLayout);
    const res = await updateProviderPreferences({ layout: nextLayout });
    if (res.ok) {
      onProvidersStateChanged(res.state);
    }
  }

  async function handleAutoToggle() {
    const next = !autoTranslate;
    setAutoTranslate(next);
    const res = await updateProviderPreferences({ autoTranslate: next });
    if (res.ok) {
      onProvidersStateChanged(res.state);
    }
  }

  async function handleSelectModel(providerId: ProviderId, model: string) {
    const res = await setActiveProvider(providerId, model);
    if (res.ok) {
      onProvidersStateChanged(res.state);
      if (sourceText.trim()) {
        void runTranslation(sourceText);
      }
    } else {
      toast.error(res.error);
    }
  }

  function handleSwapLanguages() {
    if (sourceLang === "auto") return;
    const prevSource = sourceLang;
    const prevTarget = targetLang;
    skipNextAutoRef.current = !autoTranslate;
    setSourceLang(prevTarget);
    setTargetLang(prevSource);
    if (translatedText.trim()) {
      setSourceText(translatedText);
      setTranslatedText("");
    }
  }

  async function handlePaste() {
    try {
      const clip = await navigator.clipboard.readText();
      if (clip) {
        setSourceText(clip);
      }
    } catch {
      toast.error("Clipboard access denied.");
    }
  }

  async function handleCopy() {
    if (!translatedText.trim()) return;
    try {
      await navigator.clipboard.writeText(translatedText);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      toast.error("Unable to copy text.");
    }
  }

  function stopSpeaking() {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setIsSpeaking(false);
  }

  async function handleSpeak() {
    if (isSpeaking) {
      stopSpeaking();
      return;
    }
    const clean = translatedText.trim();
    if (!clean) return;

    setIsSpeaking(true);
    const res = await speakTranslatedText({
      text: clean,
      speed: ttsSpeed,
      engine: prefs?.ttsEngine,
    });

    if (!res.ok) {
      setIsSpeaking(false);
      toast.error(res.error);
      return;
    }

    if (res.mode === "audio") {
      try {
        const audio = new Audio(res.dataUrl);
        audio.playbackRate = ttsSpeed;
        audioRef.current = audio;
        audio.onended = () => setIsSpeaking(false);
        audio.onerror = () => setIsSpeaking(false);
        await audio.play();
      } catch {
        setIsSpeaking(false);
      }
      return;
    }

    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setIsSpeaking(false);
      toast.error("Speech synthesis is unavailable in this environment.");
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = getLanguageBcp47(targetLang);
    utterance.rate = ttsSpeed;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => setIsSpeaking(false);
    window.speechSynthesis.speak(utterance);
  }

  async function handleManualSave() {
    if (!sourceText.trim() || !translatedText.trim() || !providersState) return;
    const res = await saveTranslationHistory({
      sourceText,
      translatedText,
      sourceLang,
      targetLang,
      tone,
      providerId: providersState.activeProviderId,
      model: providersState.activeModel,
      latencyMs: lastLatencyMs ?? 0,
    });
    if (res.ok) {
      setSavedFlag(true);
    }
  }

  const charCount = sourceText.length;
  const wordCount = sourceText.trim() ? sourceText.trim().split(/\s+/).length : 0;

  return (
    <div className="flex-1 min-h-0 flex flex-col px-4 pb-4 gap-3 overflow-hidden">
      {/* Control Strip (Zero divider lines, Studio Monochrome pills) */}
      <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
        {/* Left: Source -> Swap -> Target */}
        <div className="flex items-center gap-1.5">
          <Select value={sourceLang} onValueChange={setSourceLang}>
            <SelectTrigger className="h-8 w-[148px] rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] text-[12.5px] font-medium text-[#161616] dark:text-white shadow-none focus:ring-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none">
              {TRANSLATION_LANGUAGES.map((lang) => (
                <SelectItem
                  key={lang.code}
                  value={lang.code}
                  className="text-[12.5px] rounded-lg focus:bg-[#f4f4f6] dark:focus:bg-[#383838]"
                >
                  {lang.code === "auto" ? t.workspace.autoDetect : lang.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <button
            type="button"
            disabled={sourceLang === "auto"}
            onClick={handleSwapLanguages}
            title={t.textView.swapLanguages}
            aria-label={t.textView.swapLanguages}
            className="w-8 h-8 rounded-xl flex items-center justify-center bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
          </button>

          <Select value={targetLang} onValueChange={setTargetLang}>
            <SelectTrigger className="h-8 w-[156px] rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] text-[12.5px] font-medium text-[#161616] dark:text-white shadow-none focus:ring-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none">
              {TARGET_TRANSLATION_LANGUAGES.map((lang) => (
                <SelectItem
                  key={lang.code}
                  value={lang.code}
                  className="text-[12.5px] rounded-lg focus:bg-[#f4f4f6] dark:focus:bg-[#383838]"
                >
                  {lang.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {/* Right: Active Provider/Model, Tone, Glossary, 2-Option Layout Switch */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Provider / Model Quick Switcher */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="h-8 max-w-[230px] px-2.5 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] flex items-center gap-2 text-[12.5px] font-medium text-[#161616] dark:text-white cursor-pointer transition-colors"
              >
                {activeProvider && <ProviderIcon providerId={activeProvider.id} size={15} />}
                <span className="truncate">
                  {providersState?.activeModel || activeProvider?.name || t.textView.providerSelectLabel}
                </span>
                <ChevronDown className="w-3.5 h-3.5 opacity-60 shrink-0" strokeWidth={1.75} />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              className="w-64 p-1.5 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] shadow-none outline-none focus:outline-none"
            >
              {(configuredProviders.length > 0 ? configuredProviders : translationProviders).map(
                (provider) => (
                  <div key={provider.id} className="space-y-0.5 mb-1 last:mb-0">
                    <div className="px-2 py-1 flex items-center gap-2 text-[11px] font-medium text-[#737373] dark:text-[#969696]">
                      <ProviderIcon providerId={provider.id} size={13} />
                      <span className="truncate">{provider.name}</span>
                    </div>
                    {(provider.models.length > 0
                      ? provider.models.slice(0, 5)
                      : provider.selectedModel
                        ? [provider.selectedModel]
                        : []
                    ).map((modelId) => {
                      const isCurrent =
                        providersState?.activeProviderId === provider.id &&
                        providersState?.activeModel === modelId;
                      return (
                        <DropdownMenuItem
                          key={`${provider.id}:${modelId}`}
                          onClick={() => void handleSelectModel(provider.id, modelId)}
                          className="rounded-lg px-2.5 py-1.5 text-[12px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer justify-between"
                        >
                          <span className="truncate">{modelId}</span>
                          {isCurrent && (
                            <Check className="w-3.5 h-3.5 text-[#161616] dark:text-white shrink-0" strokeWidth={2} />
                          )}
                        </DropdownMenuItem>
                      );
                    })}
                  </div>
                ),
              )}
              <div className="pt-1 mt-1">
                <DropdownMenuItem
                  onClick={onOpenProviders}
                  className="rounded-lg px-2.5 py-1.5 text-[12px] text-[#737373] dark:text-[#969696] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2"
                >
                  <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>{t.textView.configureProviders}</span>
                </DropdownMenuItem>
              </div>
            </DropdownMenuContent>
          </DropdownMenu>

          {/* Tone Selector */}
          <Select value={tone} onValueChange={(v) => setTone(v as TranslationTone)}>
            <SelectTrigger className="h-8 w-[114px] rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] text-[12.5px] font-medium text-[#404040] dark:text-[#d4d4d4] shadow-none focus:ring-0">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none">
              {TONE_OPTIONS.map((option) => (
                <SelectItem
                  key={option}
                  value={option}
                  className="text-[12.5px] rounded-lg focus:bg-[#f4f4f6] dark:focus:bg-[#383838]"
                >
                  {t.textView.tones[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Glossary Toggle */}
          <button
            type="button"
            onClick={() => {
              if (glossaryCount === 0) {
                onOpenProviders();
              } else {
                setUseGlossary((prev) => !prev);
              }
            }}
            className={cn(
              "h-8 px-2.5 rounded-xl border text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors tabular-nums",
              useGlossary && glossaryCount > 0
                ? "bg-[#f4f4f6] dark:bg-[#2b2b2b] border-[#dedee2] dark:border-[#4b4b4f] text-[#161616] dark:text-white"
                : "bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white",
            )}
            title={t.textView.glossary}
          >
            <BookOpen className="w-3.5 h-3.5" strokeWidth={1.75} />
            <span>{t.textView.glossary}</span>
            {glossaryCount > 0 && (
              <span className="text-[11px] opacity-70">{glossaryCount}</span>
            )}
          </button>

          {/* 2-Option Layout Switcher (Side-by-Side vs Stacked) */}
          <div
            role="group"
            aria-label="Text translation layout"
            className="h-8 p-0.5 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] flex items-center gap-0.5"
          >
            <button
              type="button"
              onClick={() => void handleLayoutChange("side-by-side")}
              title={t.textView.layoutSideBySide}
              aria-label={t.textView.layoutSideBySide}
              aria-pressed={layout === "side-by-side"}
              className={cn(
                "w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors",
                layout === "side-by-side"
                  ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white"
                  : "text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white",
              )}
            >
              <Columns2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
            <button
              type="button"
              onClick={() => void handleLayoutChange("stacked")}
              title={t.textView.layoutStacked}
              aria-label={t.textView.layoutStacked}
              aria-pressed={layout === "stacked"}
              className={cn(
                "w-7 h-7 rounded-lg flex items-center justify-center cursor-pointer transition-colors",
                layout === "stacked"
                  ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white"
                  : "text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white",
              )}
            >
              <Rows2 className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          </div>
        </div>
      </div>

      {/* Translation Workbench Canvas (Side-by-Side or Top-Bottom) */}
      <div
        className={cn(
          "flex-1 min-h-0 grid gap-3",
          layout === "side-by-side"
            ? "grid-cols-1 lg:grid-cols-2"
            : "grid-cols-1 grid-rows-2",
        )}
      >
        {/* Source Panel */}
        <section className="min-h-0 flex flex-col rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] overflow-hidden">
          <div className="px-4 pt-3 pb-1 flex items-center justify-between shrink-0">
            <span className="text-[11.5px] font-medium text-[#737373] dark:text-[#969696]">
              {t.workspace.sourceLabel}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void handlePaste()}
                className="h-7 px-2 rounded-lg text-[11.5px] font-medium text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] flex items-center gap-1 cursor-pointer transition-colors"
              >
                <ClipboardPaste className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{t.textView.paste}</span>
              </button>
              {sourceText && (
                <button
                  type="button"
                  onClick={() => setSourceText("")}
                  title={t.textView.clear}
                  aria-label={t.textView.clear}
                  className="w-7 h-7 rounded-lg text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 px-4 py-2">
            <textarea
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  void runTranslation(sourceText);
                }
              }}
              placeholder={t.textView.sourcePlaceholder}
              className="w-full h-full resize-none bg-transparent text-[15px] leading-relaxed text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none select-text"
            />
          </div>

          <div className="px-4 pb-3 pt-1 flex items-center justify-between shrink-0 gap-2">
            <div className="flex items-center gap-3 text-[11.5px] text-[#737373] dark:text-[#969696] tabular-nums">
              <span>
                {charCount} {t.textView.characters}
              </span>
              <span>
                {wordCount} {t.textView.words}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleAutoToggle()}
                className={cn(
                  "h-8 px-2.5 rounded-xl text-[12px] font-medium cursor-pointer transition-colors",
                  autoTranslate
                    ? "bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[#161616] dark:text-white"
                    : "text-[#737373] dark:text-[#969696] hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b]",
                )}
              >
                {t.textView.autoTranslate}
              </button>

              {isStreaming ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => void abortTextTranslation(activeRequestIdRef.current ?? undefined)}
                  className="h-8 px-3 rounded-xl text-[12px] font-medium gap-1.5 bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[#161616] dark:text-white hover:bg-[#e8e8ec] dark:hover:bg-[#383838] cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  <span>{t.textView.stop}</span>
                </Button>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  disabled={!sourceText.trim()}
                  onClick={() => void runTranslation(sourceText)}
                  title={t.textView.shortcutHint}
                  className="h-8 px-3.5 rounded-xl text-[12px] font-medium gap-1.5 bg-[#161616] hover:bg-[#2b2b2b] text-white dark:bg-white dark:hover:bg-[#e5e5e5] dark:text-[#161616] cursor-pointer disabled:opacity-40"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span>{t.textView.translate}</span>
                </Button>
              )}
            </div>
          </div>
        </section>

        {/* Target Output Panel */}
        <section className="min-h-0 flex flex-col rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] overflow-hidden">
          <div className="px-4 pt-3 pb-1 flex items-center justify-between shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-[11.5px] font-medium text-[#737373] dark:text-[#969696]">
                {t.workspace.targetLabel}
              </span>
              {isStreaming && (
                <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-[#0066ff]">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#0066ff] animate-pulse" />
                  <span>{t.textView.streaming}</span>
                </span>
              )}
            </div>

            {lastLatencyMs !== null && !isStreaming && (
              <span className="text-[11px] text-[#737373] dark:text-[#969696] tabular-nums">
                {lastLatencyMs} ms
              </span>
            )}
          </div>

          <ScrollArea className="flex-1 min-h-0 px-4 py-2 pr-5">
            {errorMessage ? (
              <div className="rounded-xl bg-[#fef2f2] dark:bg-[#2a1a1a] border border-[#fecaca] dark:border-[#4c2424] p-3.5 flex items-start justify-between gap-3">
                <p className="text-[13px] leading-relaxed text-[#dc2626] dark:text-[#f87171] select-text">
                  {errorMessage}
                </p>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void runTranslation(sourceText)}
                    className="h-7 px-2.5 rounded-lg bg-[#ffffff] dark:bg-[#222222] border border-[#fecaca] dark:border-[#4c2424] text-[12px] font-medium text-[#dc2626] dark:text-[#f87171] flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" strokeWidth={1.75} />
                    <span>{t.textView.retry}</span>
                  </button>
                  {activeProvider && !activeProvider.configured && (
                    <button
                      type="button"
                      onClick={onOpenProviders}
                      className="h-7 px-2.5 rounded-lg bg-[#161616] dark:bg-white text-white dark:text-[#161616] text-[12px] font-medium cursor-pointer"
                    >
                      {t.sidebar.menuSettings}
                    </button>
                  )}
                </div>
              </div>
            ) : translatedText ? (
              <div className="text-[15px] leading-relaxed text-[#161616] dark:text-white whitespace-pre-wrap select-text">
                {translatedText}
              </div>
            ) : isStreaming ? (
              <div className="flex items-center gap-2 text-[13.5px] text-[#737373] dark:text-[#969696]">
                <Loader2 className="w-4 h-4 animate-spin text-[#0066ff]" strokeWidth={1.75} />
                <span>{t.textView.streaming}…</span>
              </div>
            ) : (
              <p className="text-[15px] leading-relaxed text-[#a3a3a3] dark:text-[#5d5d5d]">
                {t.textView.targetPlaceholder}
              </p>
            )}
          </ScrollArea>

          <div className="px-4 pb-3 pt-1 flex items-center justify-between shrink-0 gap-2">
            {/* Speak + Playback Speed */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!translatedText.trim() && !isSpeaking}
                onClick={() => void handleSpeak()}
                className={cn(
                  "h-8 px-2.5 rounded-xl text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors disabled:opacity-40 disabled:cursor-not-allowed",
                  isSpeaking
                    ? "bg-[#0066ff] text-white"
                    : "bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[#404040] dark:text-[#d4d4d4] hover:text-[#161616] dark:hover:text-white",
                )}
              >
                {isSpeaking ? (
                  <Square className="w-3 h-3 fill-current" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                <span>{isSpeaking ? t.textView.stopSpeaking : t.textView.speak}</span>
              </button>

              <Select
                value={String(ttsSpeed)}
                onValueChange={(val) => setTtsSpeed(Number(val))}
              >
                <SelectTrigger className="h-8 w-[68px] rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border-transparent text-[11.5px] font-medium text-[#404040] dark:text-[#d4d4d4] tabular-nums shadow-none focus:ring-0">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none">
                  {TTS_SPEEDS.map((spd) => (
                    <SelectItem
                      key={spd}
                      value={String(spd)}
                      className="text-[12px] tabular-nums rounded-lg"
                    >
                      {spd}x
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Save + Copy */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!sourceText.trim() || !translatedText.trim() || isStreaming}
                onClick={() => void handleManualSave()}
                className="h-8 px-2.5 rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[12px] font-medium text-[#404040] dark:text-[#d4d4d4] hover:text-[#161616] dark:hover:text-white disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                <BookmarkCheck className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{savedFlag ? t.textView.saved : t.textView.saveToHistory}</span>
              </button>

              <button
                type="button"
                disabled={!translatedText.trim()}
                onClick={() => void handleCopy()}
                className="h-8 px-3 rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[12px] font-medium text-[#161616] dark:text-white hover:bg-[#e8e8ec] dark:hover:bg-[#383838] disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 cursor-pointer transition-colors"
              >
                {copied ? (
                  <Check className="w-3.5 h-3.5 text-[#22c55e]" strokeWidth={2} />
                ) : (
                  <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                <span>{copied ? t.textView.copied : t.textView.copy}</span>
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
