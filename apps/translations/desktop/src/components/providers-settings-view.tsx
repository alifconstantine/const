import { useEffect, useState, type FormEvent } from "react";
import {
  Button,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  cn,
} from "@const/ui";
import { toast } from "sonner";
import {
  BookOpen,
  Check,
  Columns2,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Rows2,
  SlidersHorizontal,
  Trash2,
  Unplug,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import {
  clearProviderKey,
  fetchRemoteProviderModels,
  setActiveProvider,
  setProviderKey,
  testProviderConnection,
  updateGlossaryEntries,
  updateProviderConfig,
  updateProviderPreferences,
} from "../lib/desktop-client";
import type {
  GlossaryEntry,
  ProviderId,
  ProvidersStateSnapshot,
  SessionSnapshot,
  TranslationLayout,
  TranslationTone,
  TtsEngine,
} from "../vite-env";
import { ProviderIcon } from "./provider-icon";

interface ProvidersSettingsViewProps {
  providersState: ProvidersStateSnapshot | null;
  onProvidersStateChanged: (next: ProvidersStateSnapshot) => void;
  session: SessionSnapshot;
}

type SelectionKey = ProviderId | "preferences";

export function ProvidersSettingsView({
  providersState,
  onProvidersStateChanged,
  session,
}: ProvidersSettingsViewProps) {
  const { t } = useI18n();
  const [selectedKey, setSelectedKey] = useState<SelectionKey>(
    providersState?.activeProviderId ?? "const-router",
  );
  const [apiKeyInput, setApiKeyInput] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [showOverrideInput, setShowOverrideInput] = useState(false);
  const [baseUrlInput, setBaseUrlInput] = useState("");
  const [customModelInput, setCustomModelInput] = useState("");
  const [isRefreshingModels, setIsRefreshingModels] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    message: string;
  } | null>(null);

  // Glossary form
  const [glossarySource, setGlossarySource] = useState("");
  const [glossaryTarget, setGlossaryTarget] = useState("");
  const [glossaryNote, setGlossaryNote] = useState("");

  const selectedProvider =
    selectedKey !== "preferences"
      ? providersState?.providers.find((p) => p.id === selectedKey) ?? null
      : null;

  useEffect(() => {
    setApiKeyInput("");
    setShowKey(false);
    setShowOverrideInput(false);
    setTestResult(null);
    setBaseUrlInput(selectedProvider?.baseUrl ?? "");
    setCustomModelInput("");
  }, [selectedKey, selectedProvider?.baseUrl]);

  if (!providersState) {
    return (
      <div className="flex-1 flex items-center justify-center text-[#737373] dark:text-[#969696]">
        <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
      </div>
    );
  }

  const constProvider = providersState.providers.filter((p) => p.id === "const-router");
  const byokTranslationProviders = providersState.providers.filter(
    (p) => p.category === "translation" && p.id !== "const-router",
  );
  const speechProviders = providersState.providers.filter((p) => p.category === "speech");

  async function handleSaveKey(e: FormEvent) {
    e.preventDefault();
    if (!selectedProvider || !apiKeyInput.trim()) return;
    const res = await setProviderKey(selectedProvider.id, apiKeyInput);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
    setApiKeyInput("");
    setShowOverrideInput(false);
    toast.success(t.providersView.keySaved);
  }

  async function handleRemoveKey() {
    if (!selectedProvider) return;
    const res = await clearProviderKey(selectedProvider.id);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
    setTestResult(null);
    toast.success(t.providersView.keyRemoved);
  }

  async function handleSaveBaseUrl() {
    if (!selectedProvider) return;
    const res = await updateProviderConfig(selectedProvider.id, {
      baseUrl: baseUrlInput,
    });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
    toast.success(t.providersView.configSaved);
  }

  async function handleSelectModel(modelId: string) {
    if (!selectedProvider) return;
    const res = await updateProviderConfig(selectedProvider.id, {
      selectedModel: modelId,
    });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
  }

  async function handleApplyCustomModel(e: FormEvent) {
    e.preventDefault();
    if (!selectedProvider || !customModelInput.trim()) return;
    const modelId = customModelInput.trim();
    const res = await updateProviderConfig(selectedProvider.id, {
      selectedModel: modelId,
    });
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
    setCustomModelInput("");
    toast.success(t.providersView.configSaved);
  }

  async function handleRefreshModels() {
    if (!selectedProvider) return;
    setIsRefreshingModels(true);
    setTestResult(null);
    const res = await fetchRemoteProviderModels(selectedProvider.id);
    setIsRefreshingModels(false);
    if (!res.ok) {
      setTestResult({ ok: false, message: res.error });
      return;
    }
    onProvidersStateChanged(res.state);
    setTestResult({
      ok: true,
      message: `${t.providersView.modelsUpdated} (${res.models.length} · ${res.latencyMs} ms)`,
    });
  }

  async function handleTestConnection() {
    if (!selectedProvider) return;
    setIsTesting(true);
    setTestResult(null);
    const res = await testProviderConnection(selectedProvider.id);
    setIsTesting(false);
    if (!res.ok) {
      setTestResult({ ok: false, message: res.error });
      return;
    }
    setTestResult({
      ok: true,
      message: `${t.providersView.connectedResult} · ${res.latencyMs} ms (${res.modelCount})`,
    });
  }

  async function handleActivateProvider() {
    if (!selectedProvider) return;
    const res = await setActiveProvider(
      selectedProvider.id,
      selectedProvider.selectedModel || undefined,
    );
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
    toast.success(t.providersView.activeUpdated);
  }

  async function handlePreferenceUpdate(
    patch: Partial<ProvidersStateSnapshot["preferences"]>,
  ) {
    const res = await updateProviderPreferences(patch);
    if (res.ok) {
      onProvidersStateChanged(res.state);
    } else {
      toast.error(res.error);
    }
  }

  async function handleAddGlossary(e: FormEvent) {
    e.preventDefault();
    if (!providersState) return;
    const src = glossarySource.trim();
    const tgt = glossaryTarget.trim();
    if (!src || !tgt) return;

    const entry: GlossaryEntry = {
      id:
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}`,
      source: src,
      target: tgt,
      ...(glossaryNote.trim() ? { note: glossaryNote.trim() } : {}),
    };

    const res = await updateGlossaryEntries([entry, ...providersState.glossary]);
    if (!res.ok) {
      toast.error(res.error);
      return;
    }
    onProvidersStateChanged(res.state);
    setGlossarySource("");
    setGlossaryTarget("");
    setGlossaryNote("");
  }

  async function handleRemoveGlossary(id: string) {
    if (!providersState) return;
    const next = providersState.glossary.filter((item) => item.id !== id);
    const res = await updateGlossaryEntries(next);
    if (res.ok) {
      onProvidersStateChanged(res.state);
    }
  }

  const isSelectedActive =
    selectedProvider !== null &&
    providersState.activeProviderId === selectedProvider.id;

  return (
    <div className="flex-1 min-h-0 flex gap-3 px-4 pb-4 overflow-hidden">
      {/* Left Master Rail (Zero divider lines, @thesvg/react provider icons) */}
      <ScrollArea className="w-[252px] shrink-0 rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-2.5 pr-3.5">
        <div className="space-y-4 py-1">
          {[
            { label: t.providersView.constPlatform, items: constProvider },
            { label: t.providersView.byokTranslation, items: byokTranslationProviders },
            { label: t.providersView.voiceOutput, items: speechProviders },
          ].map((group) => (
            <div key={group.label}>
              <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#737373] dark:text-[#969696]">
                {group.label}
              </div>
              <div className="space-y-0.5">
                {group.items.map((provider) => {
                  const selected = selectedKey === provider.id;
                  const active = providersState.activeProviderId === provider.id;
                  return (
                    <button
                      key={provider.id}
                      type="button"
                      onClick={() => setSelectedKey(provider.id)}
                      className={cn(
                        "w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-[12.5px] cursor-pointer transition-colors text-left",
                        selected
                          ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white font-medium"
                          : "text-[#404040] dark:text-[#d4d4d4] hover:bg-[#f4f4f6]/70 dark:hover:bg-[#2b2b2b] hover:text-[#161616] dark:hover:text-white font-normal",
                      )}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <ProviderIcon providerId={provider.id} size={17} />
                        <span className="truncate">{provider.name}</span>
                      </span>
                      {(active || provider.configured) && (
                        <span
                          className={cn(
                            "w-1.5 h-1.5 rounded-full shrink-0",
                            active ? "bg-[#0066ff]" : "bg-[#22c55e]",
                          )}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}

          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#737373] dark:text-[#969696]">
              {t.providersView.workspacePrefs}
            </div>
            <button
              type="button"
              onClick={() => setSelectedKey("preferences")}
              className={cn(
                "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl text-[12.5px] cursor-pointer transition-colors text-left",
                selectedKey === "preferences"
                  ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white font-medium"
                  : "text-[#404040] dark:text-[#d4d4d4] hover:bg-[#f4f4f6]/70 dark:hover:bg-[#2b2b2b] hover:text-[#161616] dark:hover:text-white font-normal",
              )}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0 text-[#737373] dark:text-[#969696]" strokeWidth={1.75} />
              <span className="truncate">{t.providersView.preferencesItem}</span>
            </button>
          </div>
        </div>
      </ScrollArea>

      {/* Right Detail Panel */}
      <ScrollArea className="flex-1 min-w-0 rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-6 pr-7">
        {selectedProvider ? (
          <div className="max-w-2xl space-y-6">
            {/* Header */}
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-11 h-11 rounded-2xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border border-[#e2e2e4] dark:border-[#383838] flex items-center justify-center shrink-0">
                  <ProviderIcon providerId={selectedProvider.id} size={24} />
                </div>
                <div className="min-w-0">
                  <h2 className="text-[18px] font-medium tracking-tight text-[#161616] dark:text-white truncate">
                    {selectedProvider.name}
                  </h2>
                  <p className="text-[12.5px] text-[#737373] dark:text-[#969696] truncate">
                    {selectedProvider.id === "const-router"
                      ? t.providersView.constRouterDesc
                      : selectedProvider.baseUrl || t.providersView.baseUrlPlaceholder}
                  </p>
                </div>
              </div>

              {selectedProvider.category === "translation" && (
                <Button
                  type="button"
                  size="sm"
                  disabled={isSelectedActive || !selectedProvider.configured}
                  onClick={() => void handleActivateProvider()}
                  className={cn(
                    "h-8 px-3.5 rounded-xl text-[12px] font-medium gap-1.5 shrink-0 cursor-pointer",
                    isSelectedActive
                      ? "bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[#161616] dark:text-white cursor-default"
                      : "bg-[#161616] hover:bg-[#2b2b2b] text-white dark:bg-white dark:hover:bg-[#e5e5e5] dark:text-[#161616]",
                  )}
                >
                  {isSelectedActive && <Check className="w-3.5 h-3.5 text-[#0066ff]" strokeWidth={2} />}
                  <span>
                    {isSelectedActive
                      ? t.providersView.activeLabel
                      : t.providersView.setAsActive}
                  </span>
                </Button>
              )}
            </div>

            {/* Authentication Section */}
            {selectedProvider.id === "const-router" ? (
              <div className="rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] p-4 space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0">
                    <div className="text-[13px] font-medium text-[#161616] dark:text-white">
                      {selectedProvider.authSource === "api-key"
                        ? t.providersView.usingOverrideKey
                        : selectedProvider.configured
                          ? t.providersView.connectedViaAccount
                          : t.providersView.notSignedInWarning}
                    </div>
                    <div className="text-[12px] text-[#737373] dark:text-[#969696] tabular-nums truncate">
                      {selectedProvider.authSource === "api-key"
                        ? `${t.providersView.savedKeyHint}: ${selectedProvider.keyHint}`
                        : session.user?.email || session.user?.name || ""}
                    </div>
                  </div>
                  {selectedProvider.authSource === "api-key" && (
                    <button
                      type="button"
                      onClick={() => void handleRemoveKey()}
                      className="h-8 px-3 rounded-lg bg-[#ffffff] dark:bg-[#222222] text-[12px] font-medium text-[#dc2626] dark:text-[#f87171] hover:bg-[#fef2f2] dark:hover:bg-[#2a1a1a] cursor-pointer shrink-0"
                    >
                      {t.providersView.removeKey}
                    </button>
                  )}
                </div>

                <div>
                  <button
                    type="button"
                    onClick={() => setShowOverrideInput((prev) => !prev)}
                    className="text-[12px] text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white underline underline-offset-4 cursor-pointer"
                  >
                    {t.providersView.overrideKeyToggle}
                  </button>

                  {showOverrideInput && (
                    <form onSubmit={(e) => void handleSaveKey(e)} className="mt-3 flex gap-2">
                      <div className="relative flex-1">
                        <input
                          type={showKey ? "text" : "password"}
                          value={apiKeyInput}
                          onChange={(e) => setApiKeyInput(e.target.value)}
                          placeholder="sk-const-live-…"
                          autoComplete="off"
                          className="w-full h-9 pl-3 pr-9 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowKey((prev) => !prev)}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#737373] dark:text-[#969696] cursor-pointer"
                          aria-label="Toggle visibility"
                        >
                          {showKey ? (
                            <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                          ) : (
                            <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                          )}
                        </button>
                      </div>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={!apiKeyInput.trim()}
                        className="h-9 px-3.5 rounded-xl text-[12px] font-medium bg-[#161616] text-white dark:bg-white dark:text-[#161616] cursor-pointer"
                      >
                        {t.providersView.saveKey}
                      </Button>
                    </form>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[12.5px] font-medium text-[#161616] dark:text-white">
                    {t.providersView.apiKeyLabel}
                  </label>
                  {selectedProvider.keyHint && (
                    <span className="text-[11.5px] text-[#737373] dark:text-[#969696] tabular-nums">
                      {t.providersView.savedKeyHint}: {selectedProvider.keyHint}
                    </span>
                  )}
                </div>

                <form onSubmit={(e) => void handleSaveKey(e)} className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showKey ? "text" : "password"}
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={t.providersView.apiKeyPlaceholder}
                      autoComplete="off"
                      className="w-full h-9 pl-3 pr-9 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowKey((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#737373] dark:text-[#969696] cursor-pointer"
                      aria-label="Toggle visibility"
                    >
                      {showKey ? (
                        <EyeOff className="w-3.5 h-3.5" strokeWidth={1.75} />
                      ) : (
                        <Eye className="w-3.5 h-3.5" strokeWidth={1.75} />
                      )}
                    </button>
                  </div>
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!apiKeyInput.trim()}
                    className="h-9 px-3.5 rounded-xl text-[12px] font-medium bg-[#161616] text-white dark:bg-white dark:text-[#161616] cursor-pointer"
                  >
                    {t.providersView.saveKey}
                  </Button>
                  {selectedProvider.keyHint && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleRemoveKey()}
                      className="h-9 px-3 rounded-xl text-[12px] font-medium border-[#e2e2e4] dark:border-[#383838] bg-[#ffffff] dark:bg-[#222222] text-[#dc2626] dark:text-[#f87171] hover:bg-[#fef2f2] dark:hover:bg-[#2a1a1a] cursor-pointer"
                    >
                      {t.providersView.removeKey}
                    </Button>
                  )}
                </form>
              </div>
            )}

            {/* HTTPS Endpoint URL (Editable for Custom or override) */}
            {selectedProvider.id !== "const-router" && (
              <div className="space-y-2">
                <label className="block text-[12.5px] font-medium text-[#161616] dark:text-white">
                  {t.providersView.baseUrlLabel}
                </label>
                <div className="flex gap-2">
                  <input
                    type="url"
                    value={baseUrlInput}
                    onChange={(e) => setBaseUrlInput(e.target.value)}
                    placeholder={t.providersView.baseUrlPlaceholder}
                    className="flex-1 h-9 px-3 rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleSaveBaseUrl()}
                    className="h-9 px-3.5 rounded-xl text-[12px] font-medium border-[#e2e2e4] dark:border-[#383838] bg-[#ffffff] dark:bg-[#222222] text-[#161616] dark:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] cursor-pointer"
                  >
                    {t.providersView.applyCustomModel}
                  </Button>
                </div>
              </div>
            )}

            {/* Model Selection + Refresh Models + Test Connection */}
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[12.5px] font-medium text-[#161616] dark:text-white">
                  {t.providersView.modelLabel}
                </label>
                <button
                  type="button"
                  disabled={isRefreshingModels}
                  onClick={() => void handleRefreshModels()}
                  className="text-[12px] font-medium text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw
                    className={cn("w-3.5 h-3.5", isRefreshingModels && "animate-spin")}
                    strokeWidth={1.75}
                  />
                  <span>{t.providersView.fetchModels}</span>
                </button>
              </div>

              {selectedProvider.models.length > 0 && (
                <Select
                  value={selectedProvider.selectedModel || selectedProvider.models[0]}
                  onValueChange={(val) => void handleSelectModel(val)}
                >
                  <SelectTrigger className="h-9 w-full rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white shadow-none focus:ring-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none max-h-64">
                    {selectedProvider.models.map((modelId) => (
                      <SelectItem
                        key={modelId}
                        value={modelId}
                        className="text-[12.5px] rounded-lg focus:bg-[#f4f4f6] dark:focus:bg-[#383838]"
                      >
                        {modelId}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}

              <form onSubmit={(e) => void handleApplyCustomModel(e)} className="flex gap-2">
                <input
                  type="text"
                  value={customModelInput}
                  onChange={(e) => setCustomModelInput(e.target.value)}
                  placeholder={t.providersView.customModelPlaceholder}
                  className="flex-1 h-9 px-3 rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                />
                <Button
                  type="submit"
                  size="sm"
                  variant="outline"
                  disabled={!customModelInput.trim()}
                  className="h-9 px-3.5 rounded-xl text-[12px] font-medium border-[#e2e2e4] dark:border-[#383838] bg-[#ffffff] dark:bg-[#222222] text-[#161616] dark:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] cursor-pointer"
                >
                  {t.providersView.applyCustomModel}
                </Button>
              </form>
            </div>

            {/* Test Connection Row */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={isTesting}
                onClick={() => void handleTestConnection()}
                className="h-9 px-4 rounded-xl text-[12px] font-medium gap-2 border-[#e2e2e4] dark:border-[#383838] bg-[#f4f4f6] dark:bg-[#2b2b2b] hover:bg-[#e8e8ec] dark:hover:bg-[#383838] text-[#161616] dark:text-white cursor-pointer"
              >
                {isTesting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />
                ) : (
                  <Unplug className="w-3.5 h-3.5" strokeWidth={1.75} />
                )}
                <span>{isTesting ? t.providersView.testing : t.providersView.testConnection}</span>
              </Button>

              {testResult && (
                <span
                  className={cn(
                    "text-[12px] font-medium tabular-nums",
                    testResult.ok
                      ? "text-[#16a34a] dark:text-[#4ade80]"
                      : "text-[#dc2626] dark:text-[#f87171]",
                  )}
                >
                  {testResult.message}
                </span>
              )}
            </div>
          </div>
        ) : (
          /* Glossary & Translation Defaults */
          <div className="max-w-2xl space-y-6">
            <div>
              <h2 className="text-[18px] font-medium tracking-tight text-[#161616] dark:text-white">
                {t.providersView.prefsTitle}
              </h2>
            </div>

            {/* Default Preferences Card */}
            <div className="rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] p-4 space-y-4">
              {/* Default Layout (2 options) */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-[13px] font-medium text-[#161616] dark:text-white">
                  {t.providersView.defaultLayoutLabel}
                </span>
                <div className="flex items-center gap-1 p-0.5 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838]">
                  {(
                    [
                      { id: "side-by-side", label: t.textView.layoutSideBySide, icon: Columns2 },
                      { id: "stacked", label: t.textView.layoutStacked, icon: Rows2 },
                    ] as const
                  ).map((opt) => {
                    const LayoutIcon = opt.icon;
                    const active = providersState.preferences.layout === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          void handlePreferenceUpdate({ layout: opt.id as TranslationLayout })
                        }
                        className={cn(
                          "h-7 px-2.5 rounded-lg text-[12px] font-medium flex items-center gap-1.5 cursor-pointer transition-colors",
                          active
                            ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white"
                            : "text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white",
                        )}
                      >
                        <LayoutIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Default Tone */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-[13px] font-medium text-[#161616] dark:text-white">
                  {t.providersView.defaultToneLabel}
                </span>
                <Select
                  value={providersState.preferences.defaultTone}
                  onValueChange={(val) =>
                    void handlePreferenceUpdate({ defaultTone: val as TranslationTone })
                  }
                >
                  <SelectTrigger className="h-8 w-44 rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] text-[12.5px] shadow-none focus:ring-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none">
                    {(["natural", "formal", "casual", "technical"] as const).map((tone) => (
                      <SelectItem key={tone} value={tone} className="text-[12.5px] rounded-lg">
                        {t.textView.tones[tone]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Speech Output Engine */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-[13px] font-medium text-[#161616] dark:text-white">
                  {t.providersView.ttsEngineLabel}
                </span>
                <Select
                  value={providersState.preferences.ttsEngine}
                  onValueChange={(val) =>
                    void handlePreferenceUpdate({ ttsEngine: val as TtsEngine })
                  }
                >
                  <SelectTrigger className="h-8 w-56 rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] text-[12.5px] shadow-none focus:ring-0">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl bg-[#ffffff] dark:bg-[#222222] border-[#e2e2e4] dark:border-[#383838] shadow-none">
                    {(["system", "openai", "elevenlabs"] as const).map((eng) => (
                      <SelectItem key={eng} value={eng} className="text-[12.5px] rounded-lg">
                        {t.providersView.ttsEngines[eng]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {/* Auto Translate Switch */}
              <div className="flex items-center justify-between gap-4">
                <span className="text-[13px] font-medium text-[#161616] dark:text-white">
                  {t.providersView.defaultAutoTranslateLabel}
                </span>
                <Switch
                  checked={providersState.preferences.autoTranslate}
                  onCheckedChange={(checked) =>
                    void handlePreferenceUpdate({ autoTranslate: checked })
                  }
                />
              </div>
            </div>

            {/* Terminology Glossary Card */}
            <div className="rounded-xl bg-[#f4f4f6] dark:bg-[#2b2b2b] p-4 space-y-4">
              <div className="flex items-start gap-2.5">
                <BookOpen className="w-4 h-4 mt-0.5 text-[#737373] dark:text-[#969696]" strokeWidth={1.75} />
                <div>
                  <h3 className="text-[13.5px] font-medium text-[#161616] dark:text-white">
                    {t.providersView.glossaryTitle}
                  </h3>
                  <p className="text-[12px] text-[#737373] dark:text-[#969696]">
                    {t.providersView.glossaryDesc}
                  </p>
                </div>
              </div>

              <form onSubmit={(e) => void handleAddGlossary(e)} className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <input
                  type="text"
                  value={glossarySource}
                  onChange={(e) => setGlossarySource(e.target.value)}
                  placeholder={t.providersView.sourceTermPlaceholder}
                  className="h-9 px-3 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                />
                <input
                  type="text"
                  value={glossaryTarget}
                  onChange={(e) => setGlossaryTarget(e.target.value)}
                  placeholder={t.providersView.targetTermPlaceholder}
                  className="h-9 px-3 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                />
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={glossaryNote}
                    onChange={(e) => setGlossaryNote(e.target.value)}
                    placeholder={t.providersView.notePlaceholder}
                    className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
                  />
                  <Button
                    type="submit"
                    size="sm"
                    disabled={!glossarySource.trim() || !glossaryTarget.trim()}
                    className="h-9 px-3 rounded-xl text-[12px] font-medium gap-1 bg-[#161616] text-white dark:bg-white dark:text-[#161616] cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.75} />
                    <span>{t.providersView.addTerm}</span>
                  </Button>
                </div>
              </form>

              {providersState.glossary.length === 0 ? (
                <p className="text-[12px] text-[#737373] dark:text-[#969696]">
                  {t.providersView.emptyGlossary}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {providersState.glossary.map((entry) => (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838]"
                    >
                      <div className="min-w-0 flex items-center gap-2 text-[12.5px]">
                        <span className="font-medium text-[#161616] dark:text-white truncate">
                          {entry.source}
                        </span>
                        <span className="text-[#737373] dark:text-[#969696]">→</span>
                        <span className="text-[#404040] dark:text-[#d4d4d4] truncate">
                          {entry.target}
                        </span>
                        {entry.note && (
                          <span className="text-[11px] text-[#737373] dark:text-[#969696] truncate">
                            ({entry.note})
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => void handleRemoveGlossary(entry.id)}
                        className="w-7 h-7 rounded-lg flex items-center justify-center text-[#737373] dark:text-[#969696] hover:text-[#dc2626] dark:hover:text-[#f87171] hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] cursor-pointer shrink-0"
                        aria-label="Remove term"
                      >
                        <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
