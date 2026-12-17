import { useCallback, useEffect, useMemo, useState } from "react";
import { ScrollArea } from "@const/ui";
import { Check, Gauge, Plus, RefreshCw, Settings, X } from "lucide-react";
import type {
  NotchAiUsageProvider,
  NotchAiUsageResponse,
  NotchAiUsageWindow,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import { BrandLogo } from "../../settings/brand-icons";

const USAGE_SELECTED_STORAGE_KEY = "constdive_usage_selected_providers";

const PROVIDER_CATALOG: ReadonlyArray<{
  id: string;
  label: string;
  fullName: string;
}> = [
  { id: "const-router", label: "Const", fullName: "Const Harness" },
  { id: "openai-codex", label: "Codex", fullName: "OpenAI (Codex)" },
  { id: "google-antigravity", label: "Antigravity", fullName: "Google Antigravity" },
  { id: "google-gemini-cli", label: "Gemini", fullName: "Gemini" },
  { id: "anthropic", label: "Claude", fullName: "Claude (Anthropic)" },
  { id: "xai-oauth", label: "SpaceXAI", fullName: "xAI (SpaceXAI)" },
  { id: "kimi-code", label: "Kimi", fullName: "Kimi" },
  { id: "zai", label: "GLM", fullName: "Z.AI (GLM)" },
  { id: "openrouter", label: "OpenRouter", fullName: "OpenRouter" },
];

const VALID_PROVIDER_IDS = new Set(PROVIDER_CATALOG.map((p) => p.id));

function loadSelectedProviders(): string[] {
  try {
    const raw = localStorage.getItem(USAGE_SELECTED_STORAGE_KEY);
    if (!raw) return ["const-router"];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return ["const-router"];
    const valid = parsed.filter(
      (id): id is string => typeof id === "string" && VALID_PROVIDER_IDS.has(id),
    );
    return valid.length > 0 ? Array.from(new Set(valid)) : ["const-router"];
  } catch {
    return ["const-router"];
  }
}

function formatResetCountdown(resetsAt?: number): string {
  if (!resetsAt || !Number.isFinite(resetsAt)) return "";
  const ms = resetsAt > 1e12 ? resetsAt - Date.now() : resetsAt * 1000 - Date.now();
  if (ms <= 0) return "<1m";
  const totalMins = Math.floor(ms / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function getWindowMetrics(win: NotchAiUsageWindow): {
  usedPct: number | null;
  remainingLabel: string;
} {
  let usedPct: number | null = null;
  if (typeof win.usedPercent === "number" && Number.isFinite(win.usedPercent)) {
    usedPct = Math.max(0, Math.min(100, win.usedPercent));
  } else if (
    typeof win.remainingPercent === "number" &&
    Number.isFinite(win.remainingPercent)
  ) {
    usedPct = Math.max(0, Math.min(100, 100 - win.remainingPercent));
  }
  const remPct =
    typeof win.remainingPercent === "number" && Number.isFinite(win.remainingPercent)
      ? Math.max(0, Math.min(100, Math.round(win.remainingPercent)))
      : usedPct !== null
        ? Math.max(0, Math.min(100, Math.round(100 - usedPct)))
        : null;
  const remainingLabel =
    win.detail ?? (remPct !== null ? `${remPct}% left` : "");
  return { usedPct, remainingLabel };
}

export function UsageTab({ dark }: { dark: boolean }) {
  const { t } = useTranslation();
  const [selectedIds, setSelectedIds] = useState<string[]>(loadSelectedProviders);
  const [data, setData] = useState<NotchAiUsageResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);

  const fetchUsage = useCallback(async (forceRefresh = false) => {
    const api = window.electron?.constdive;
    if (!api?.getAiUsage) return;
    setLoading(true);
    try {
      const res = await api.getAiUsage(forceRefresh);
      if (res && Array.isArray(res.providers)) {
        setData(res);
      }
    } catch {
      // ignore transient IPC failure
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchUsage(false);
    const unsubUsage = window.electron?.constdive?.onAiUsageUpdated?.(() => {
      void fetchUsage(false);
    });
    const unsubOAuth = window.electron?.constdive?.onRateLimitsUpdated?.(() => {
      void fetchUsage(false);
    });
    return () => {
      unsubUsage?.();
      unsubOAuth?.();
    };
  }, [fetchUsage]);

  const toggleProvider = (id: string) => {
    setSelectedIds((prev) => {
      const hasPrevConnected = prev.some((pid) =>
        connectedProviders.some((p) => p.id === pid),
      );
      const base =
        !hasPrevConnected && connectedProviders.length > 0
          ? connectedProviders.map((p) => p.id)
          : prev;
      const exists = base.includes(id);
      let next = exists ? base.filter((item) => item !== id) : [...base, id];
      if (next.length === 0) {
        next = connectedProviders.length > 0 ? [connectedProviders[0]!.id] : ["const-router"];
      }
      try {
        localStorage.setItem(USAGE_SELECTED_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const providerMap = useMemo(() => {
    const map = new Map<string, NotchAiUsageProvider>();
    for (const provider of data?.providers ?? []) {
      map.set(provider.id, provider);
    }
    return map;
  }, [data]);

  const connectedProviders = useMemo(
    () => (data?.providers ?? []).filter((p) => p.connected),
    [data],
  );

  const catalogList = useMemo(() => {
    const known = new Set(PROVIDER_CATALOG.map((p) => p.id));
    const extras = connectedProviders
      .filter((p) => !known.has(p.id))
      .map((p) => ({ id: p.id, label: p.shortName, fullName: p.name }));
    return [...PROVIDER_CATALOG, ...extras];
  }, [connectedProviders]);

  const effectiveSelectedIds = useMemo(() => {
    const hasSelectedConnected = selectedIds.some((id) =>
      connectedProviders.some((p) => p.id === id),
    );
    if (!hasSelectedConnected && connectedProviders.length > 0) {
      return connectedProviders.map((p) => p.id);
    }
    return selectedIds;
  }, [connectedProviders, selectedIds]);

  const visibleProviders = useMemo(() => {
    return catalogList
      .filter((item) => effectiveSelectedIds.includes(item.id))
      .map((item): NotchAiUsageProvider => {
        const loaded = providerMap.get(item.id);
        if (loaded) return loaded;
        return {
          id: item.id,
          name: item.fullName,
          shortName: item.label,
          connected: false,
          windows: [],
        };
      });
  }, [catalogList, effectiveSelectedIds, providerMap]);

  // Strictly monochrome Const Harness palette (zero blue accents)
  const cardBg = dark ? "bg-[#222222]" : "bg-[#f4f4f5]";
  const innerBg = dark ? "bg-[#1a1a1a]" : "bg-[#ececef]";
  const popoverBg = dark ? "bg-[#1c1c1c] shadow-2xl" : "bg-white shadow-xl";
  const trackBg = dark ? "bg-[#2e2e2e]" : "bg-[#d4d4d8]";
  const chipBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#e4e4e7]"
    : "bg-[#e4e4e7] hover:bg-[#dadadf] text-[#161616]";
  const primaryBtn = dark
    ? "bg-white text-[#161616] hover:bg-white/90"
    : "bg-[#161616] text-white hover:bg-[#262626]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const isSingle = visibleProviders.length === 1;

  if (data === null && loading) {
    return (
      <div className={`relative h-full rounded-2xl ${cardBg} p-2.5 flex flex-col gap-2`}>
        <div className="flex items-center gap-1.5">
          <div className={`h-6 w-20 rounded-lg animate-pulse ${innerBg}`} />
          <div className={`h-6 w-24 rounded-lg animate-pulse ${innerBg}`} />
        </div>
        <div className="grid grid-cols-2 gap-2 flex-1 min-h-0">
          <div className={`rounded-xl animate-pulse ${innerBg}`} />
          <div className={`rounded-xl animate-pulse ${innerBg}`} />
        </div>
      </div>
    );
  }

  if (data !== null && connectedProviders.length === 0) {
    return (
      <div className={`relative h-full rounded-2xl ${cardBg} p-5 flex flex-col items-center justify-center gap-3 text-center`}>
        <div className={`size-10 rounded-full flex items-center justify-center ${innerBg}`}>
          <Gauge className={`size-5 ${textMuted}`} />
        </div>
        <div className="space-y-1 max-w-[360px]">
          <div className={`text-[12.5px] font-medium ${textPrimary}`}>
            {t("constDive.usageUnconfiguredTitle")}
          </div>
          <div className={`text-[11px] leading-relaxed ${textMuted}`}>
            {t("constDive.usageUnconfiguredDesc")}
          </div>
        </div>
        <div className="flex items-center gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => void fetchUsage(true)}
            className={`h-7 px-3 rounded-lg text-[11px] font-medium inline-flex items-center gap-1.5 cursor-pointer outline-none ${chipBg}`}
          >
            <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
            <span>{t("constDive.agentsRefresh")}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              void window.electron?.constdive?.openSettings?.("agents")
            }
            className={`h-7 px-3 rounded-lg text-[11px] font-medium cursor-pointer outline-none ${primaryBtn}`}
          >
            {t("constDive.openSettings")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`relative h-full rounded-2xl ${cardBg} p-2.5 flex flex-col gap-2`}>
      {/* Single-Row Top Bar: Selected Chips + "+ Providers" Popover Trigger | Refresh + Settings */}
      <div className="flex items-center justify-between gap-2 shrink-0">
        <div className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto no-scrollbar">
          {visibleProviders.map((prov) => (
            <div
              key={prov.id}
              className={`h-6 pl-2 pr-1.5 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1.5 shrink-0 ${
                dark ? "bg-[#323232] text-white" : "bg-white text-[#161616] shadow-2xs"
              }`}
            >
              <BrandLogo provider={prov.id} className="size-3 shrink-0" />
              <span>{prov.shortName}</span>
              {effectiveSelectedIds.length > 1 && (
                <button
                  type="button"
                  onClick={() => toggleProvider(prov.id)}
                  className={`p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 cursor-pointer outline-none ${textMuted}`}
                >
                  <X className="size-2.5" />
                </button>
              )}
            </div>
          ))}

          <button
            type="button"
            onClick={() => setPickerOpen((v) => !v)}
            className={`h-6 px-2 rounded-lg text-[10.5px] font-medium inline-flex items-center gap-1 shrink-0 transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <Plus className="size-3" />
            <span>{t("constDive.usageProviders")}</span>
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void fetchUsage(true)}
            title={t("constDive.usageRefresh")}
            className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <RefreshCw className={`size-3 ${loading ? "animate-spin" : ""}`} />
          </button>
          <button
            type="button"
            onClick={() =>
              void window.electron?.constdive?.openSettings?.("agents")
            }
            title={t("constDive.usageManage")}
            className={`size-6 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer outline-none ${chipBg}`}
          >
            <Settings className="size-3" />
          </button>
        </div>
      </div>

      {/* Neat 2-Column Provider Selector Popover */}
      {pickerOpen && (
        <div className={`absolute left-2.5 top-10 z-30 w-64 rounded-xl p-2 ${popoverBg}`}>
          <div className={`px-1.5 pb-1.5 text-[10px] font-medium ${textMuted}`}>
            {t("constDive.usageProviders")}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {catalogList.map((item) => {
              const selected = effectiveSelectedIds.includes(item.id);
              const live = providerMap.get(item.id);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => toggleProvider(item.id)}
                  className={`h-7 px-2 rounded-lg text-[11px] font-medium flex items-center justify-between gap-1.5 transition-colors cursor-pointer outline-none ${
                    selected
                      ? dark
                        ? "bg-[#383838] text-white"
                        : "bg-[#e4e4e7] text-[#161616]"
                      : `${innerBg} ${textMuted} ${dark ? "hover:text-white" : "hover:text-[#161616]"}`
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <BrandLogo provider={item.id} className="size-3 shrink-0" />
                    <span className="truncate">{item.label}</span>
                    {live?.connected && (
                      <span className="size-1.5 rounded-full bg-emerald-500 shrink-0" />
                    )}
                  </span>
                  {selected && <Check className="size-3 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Clean Usage Cards */}
      <ScrollArea className="flex-1 min-h-0" onClick={() => pickerOpen && setPickerOpen(false)}>
        <div
          className={`pr-1 ${
            isSingle ? "h-full flex flex-col" : "grid grid-cols-2 gap-2"
          }`}
        >
          {visibleProviders.map((provider) => {
            const isConst = provider.id === "const-router";
            const hasBalance = typeof provider.availableUsd === "number";
            return (
              <div
                key={provider.id}
                className={`rounded-xl ${innerBg} p-3 flex flex-col justify-between gap-2.5 ${
                  isSingle ? "flex-1" : ""
                }`}
              >
                {/* Card Header */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={`size-7 rounded-lg flex items-center justify-center shrink-0 ${
                        dark ? "bg-[#242424]" : "bg-white"
                      }`}
                    >
                      <BrandLogo provider={provider.id} className="size-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[12px] font-medium truncate ${textPrimary}`}>
                          {provider.name}
                        </span>
                        {provider.planType && (
                          <span
                            className={`px-1.5 py-0.5 rounded text-[9px] font-medium uppercase tracking-wide shrink-0 ${
                              dark
                                ? "bg-[#2b2b2b] text-[#b4b4b4]"
                                : "bg-[#e4e4e7] text-[#52525b]"
                            }`}
                          >
                            {provider.planType}
                          </span>
                        )}
                      </div>
                      {provider.email && (
                        <div className={`text-[10px] truncate ${textMuted}`}>
                          {provider.email}
                        </div>
                      )}
                    </div>
                  </div>

                  {hasBalance ? (
                    <div className="text-right shrink-0">
                      <div className={`text-[15px] font-semibold tabular-nums tracking-tight ${textPrimary}`}>
                        ${provider.availableUsd!.toFixed(2)}
                      </div>
                      <div className={`text-[9.5px] uppercase tracking-wider ${textMuted}`}>
                        {t("constDive.usageAvailable")}
                      </div>
                    </div>
                  ) : provider.connected ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-500 shrink-0">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      {t("constDive.usageConnected")}
                    </span>
                  ) : null}
                </div>

                {/* Card Body */}
                {!provider.connected ? (
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className={`text-[10.5px] leading-snug ${textMuted}`}>
                      {isConst
                        ? t("constDive.usageSignInHint")
                        : t("constDive.usageNotConnected")}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void window.electron?.constdive?.openSettings?.(
                          isConst ? "account" : "agents",
                        )
                      }
                      className={`h-6 px-2.5 rounded-lg text-[10.5px] font-medium shrink-0 transition-colors cursor-pointer outline-none ${primaryBtn}`}
                    >
                      {t("constDive.usageConnect")}
                    </button>
                  </div>
                ) : provider.windows.length > 0 ? (
                  <div className={`grid gap-2 ${isSingle && provider.windows.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                    {provider.windows.map((win, idx) => {
                      const { usedPct, remainingLabel } = getWindowMetrics(win);
                      const resetText = formatResetCountdown(win.resetsAt);
                      const barColor =
                        usedPct !== null && usedPct >= 95
                          ? "bg-red-500"
                          : usedPct !== null && usedPct >= 80
                            ? "bg-amber-500"
                            : dark
                              ? "bg-white/85"
                              : "bg-[#161616]";
                      return (
                        <div key={`${win.label}-${idx}`} className="flex flex-col gap-1 min-w-0">
                          <div className="flex items-center justify-between gap-2 text-[10.5px]">
                            <span className={`truncate font-medium ${textPrimary}`}>
                              {win.label}
                            </span>
                            <span className={`shrink-0 tabular-nums ${textMuted}`}>
                              {remainingLabel}
                            </span>
                          </div>
                          {usedPct !== null && (
                            <div className={`h-1 w-full rounded-full overflow-hidden ${trackBg}`}>
                              <div
                                className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                                style={{ width: `${usedPct}%` }}
                              />
                            </div>
                          )}
                          {resetText && (
                            <div className={`text-[9.5px] ${textMuted}`}>
                              {t("constDive.usageResetsIn")} {resetText}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ) : hasBalance ? null : (
                  <div className={`text-[10.5px] ${textMuted}`}>
                    {t("constDive.usageNoLimitsYet")}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
