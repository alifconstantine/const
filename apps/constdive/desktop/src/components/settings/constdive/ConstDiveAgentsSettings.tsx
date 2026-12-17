import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollArea, toast } from "@const/ui";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  ExternalLink,
  Loader2,
  LogIn,
  RefreshCw,
} from "lucide-react";
import type {
  CliAgentAccountDetail,
  CliAgentDetails,
  CliAgentId,
  CliAgentInfo,
} from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";
import { BrandLogo } from "../brand-icons";
import {
  SettingsRow,
  SettingsSection,
  settingsButton,
  settingsPrimaryButton,
} from "../settings-controls";

let cachedAgentsSnapshot: CliAgentInfo[] | null = null;
const cachedDetailsSnapshot = new Map<CliAgentId, CliAgentDetails>();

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

function AgentRowSkeleton() {
  return (
    <div className="flex min-h-12 items-center justify-between gap-4 py-2.5 animate-pulse">
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="h-3.5 w-32 rounded bg-neutral-200 dark:bg-[#2b2b2b]" />
        <div className="h-2.5 w-52 rounded bg-neutral-200/70 dark:bg-[#252525]" />
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <div className="size-7 rounded-lg bg-neutral-200 dark:bg-[#2b2b2b]" />
        <div className="h-5 w-20 rounded-full bg-neutral-200 dark:bg-[#2b2b2b]" />
        <div className="h-8 w-20 rounded-[8px] bg-neutral-200 dark:bg-[#2b2b2b]" />
      </div>
    </div>
  );
}

function AccountDetailCard({
  acc,
  labels,
}: {
  acc: CliAgentAccountDetail;
  labels: {
    remaining: string;
    savedResets: string;
    oauth: string;
    apiKey: string;
    env: string;
    disabled: string;
  };
}) {
  const authLabel =
    acc.authType === "oauth"
      ? labels.oauth
      : acc.authType === "api_key"
        ? labels.apiKey
        : labels.env;

  return (
    <div className="rounded-xl bg-white dark:bg-[#222222] px-3 py-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <div className="size-6 rounded-md bg-black/5 dark:bg-[#2b2b2b] flex items-center justify-center shrink-0">
            <BrandLogo
              provider={acc.provider}
              className="size-3.5 text-neutral-900 dark:text-white"
            />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-medium text-neutral-900 dark:text-white truncate">
                {acc.providerLabel}
              </span>
              {acc.planType && (
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-medium uppercase bg-black/5 text-neutral-600 dark:bg-[#2b2b2b] dark:text-[#d4d4d4]">
                  {acc.planType}
                </span>
              )}
              <span className="px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-black/5 text-neutral-500 dark:bg-[#2b2b2b] dark:text-[#969696]">
                {authLabel}
              </span>
              {acc.status === "disabled" && (
                <span className="px-1.5 py-0.5 rounded text-[9.5px] font-medium bg-red-500/10 text-red-500">
                  {labels.disabled}
                </span>
              )}
            </div>
            <div className="text-[11px] text-neutral-500 dark:text-[#969696] truncate">
              {acc.accountLabel}
              {acc.orgName && acc.orgName !== acc.planType && acc.orgName !== acc.accountLabel
                ? ` · ${acc.orgName}`
                : ""}
            </div>
          </div>
        </div>

        {typeof acc.savedResets === "number" && acc.savedResets > 0 && (
          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-black/5 text-neutral-700 dark:bg-[#2b2b2b] dark:text-[#d4d4d4] shrink-0 tabular-nums">
            +{acc.savedResets} {labels.savedResets}
          </span>
        )}
      </div>

      {acc.windows.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
          {acc.windows.map((win, idx) => {
            const usedPct =
              typeof win.usedPercent === "number"
                ? Math.max(0, Math.min(100, win.usedPercent))
                : typeof win.remainingPercent === "number"
                  ? Math.max(0, Math.min(100, 100 - win.remainingPercent))
                  : null;
            const remText =
              typeof win.remainingPercent === "number"
                ? `${Math.round(win.remainingPercent)}% ${labels.remaining}`
                : win.detail || "";
            const resetText = formatResetCountdown(win.resetsAt);
            const barColor =
              usedPct !== null && usedPct >= 95
                ? "bg-red-500"
                : usedPct !== null && usedPct >= 80
                  ? "bg-amber-500"
                  : "bg-neutral-900 dark:bg-white";

            return (
              <div
                key={`${win.label}-${idx}`}
                className="rounded-lg bg-neutral-100/80 dark:bg-[#1a1a1a] px-2.5 py-2 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-medium text-neutral-800 dark:text-[#e4e4e7] truncate">
                    {win.label}
                  </span>
                  <span className="tabular-nums text-neutral-500 dark:text-[#969696] shrink-0">
                    {remText}
                  </span>
                </div>
                {usedPct !== null && (
                  <div className="h-1 w-full rounded-full bg-neutral-200 dark:bg-[#2b2b2b] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${usedPct}%` }}
                    />
                  </div>
                )}
                {resetText && (
                  <div className="text-[10px] text-neutral-500 dark:text-[#969696]">
                    {resetText}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function ConstDiveAgentsSettings() {
  const { t } = useTranslation();
  const [agents, setAgents] = useState<CliAgentInfo[]>(() => cachedAgentsSnapshot ?? []);
  const [loading, setLoading] = useState(() => cachedAgentsSnapshot === null);
  const [installingId, setInstallingId] = useState<CliAgentId | null>(null);
  const [installLog, setInstallLog] = useState("");
  const [installTargetName, setInstallTargetName] = useState("");
  const [expandedId, setExpandedId] = useState<CliAgentId | null>(null);
  const [detailsById, setDetailsById] = useState<Partial<Record<CliAgentId, CliAgentDetails>>>(
    () => Object.fromEntries(cachedDetailsSnapshot.entries()),
  );
  const [loadingDetailId, setLoadingDetailId] = useState<CliAgentId | null>(null);
  const lastFocusRefreshRef = useRef(0);
  const expandedIdRef = useRef<CliAgentId | null>(null);
  expandedIdRef.current = expandedId;

  const fetchDetails = useCallback(async (id: CliAgentId, forceRefresh = false) => {
    const api = window.electron?.constdive;
    if (!api?.getCliAgentDetails) return;
    setLoadingDetailId(id);
    try {
      const det = await api.getCliAgentDetails(id, forceRefresh);
      if (det) {
        cachedDetailsSnapshot.set(id, det);
        setDetailsById((prev) => ({ ...prev, [id]: det }));
      }
    } finally {
      setLoadingDetailId((cur) => (cur === id ? null : cur));
    }
  }, []);

  const refreshAgents = useCallback(
    async (forceRefresh = false) => {
      const api = window.electron?.constdive;
      if (!api?.listCliAgents) return;
      setLoading(true);
      try {
        const list = await api.listCliAgents(forceRefresh);
        if (Array.isArray(list)) {
          cachedAgentsSnapshot = list;
          setAgents(list);
        }
        if (expandedIdRef.current) {
          void fetchDetails(expandedIdRef.current, forceRefresh);
        }
      } finally {
        setLoading(false);
      }
    },
    [fetchDetails],
  );

  useEffect(() => {
    void refreshAgents(false);
    const offStatus = window.electron?.constdive?.onHarnessStatusChanged?.(() => {
      void refreshAgents(false);
    });
    const offLog = window.electron?.constdive?.onAgentInstallLog?.((data) => {
      if (!data?.chunk) return;
      setInstallLog((prev) => (prev + data.chunk).slice(-12_000));
    });
    const onFocus = () => {
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 2000) return;
      lastFocusRefreshRef.current = now;
      void refreshAgents(true);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      offStatus?.();
      offLog?.();
      window.removeEventListener("focus", onFocus);
    };
  }, [refreshAgents]);

  const handleToggleExpand = (agent: CliAgentInfo) => {
    if (!agent.installed && agent.id !== "const-harness") return;
    if (expandedId === agent.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(agent.id);
    void fetchDetails(agent.id, false);
  };

  const handleInstall = async (agent: CliAgentInfo) => {
    const api = window.electron?.constdive;
    if (!api?.installCliAgent || installingId) return;
    setInstallingId(agent.id);
    setInstallTargetName(agent.name);
    setInstallLog("");
    try {
      const res = await api.installCliAgent(agent.id);
      if (res?.success) {
        toast.success(`${agent.name} installed`);
      } else if (res?.error) {
        toast.error(res.error);
      }
      await refreshAgents(true);
    } finally {
      setInstallingId(null);
    }
  };

  const handleLogin = async (agent: CliAgentInfo) => {
    const api = window.electron?.constdive;
    if (!api?.loginCliAgent) return;
    const res = await api.loginCliAgent(agent.id);
    if (!res?.success && res?.error) {
      toast.error(res.error);
    }
  };

  const harnessAgent = agents.find((a) => a.id === "const-harness");
  const cliAgents = agents.filter((a) => a.id !== "const-harness");

  const renderStatusBadge = (agent: CliAgentInfo) => {
    switch (agent.status) {
      case "connected":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
            <span className="size-1.5 rounded-full bg-emerald-500" />
            {t("constDive.agentsStatusConnected")}
          </span>
        );
      case "ready":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-500">
            <Check className="size-3" />
            <span>{t("constDive.agentsStatusReady")}</span>
            {typeof agent.accountCount === "number" && agent.accountCount > 0 && (
              <span className="opacity-80 tabular-nums">
                · {agent.accountCount}
              </span>
            )}
          </span>
        );
      case "needs_login":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-500">
            {t("constDive.agentsStatusNeedsLogin")}
          </span>
        );
      case "offline":
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] font-medium text-neutral-500 dark:bg-white/5 dark:text-[#969696]">
            {t("constDive.agentsStatusOffline")}
          </span>
        );
      default:
        return (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-black/5 px-2.5 py-0.5 text-[11px] font-medium text-neutral-500 dark:bg-white/5 dark:text-[#969696]">
            {t("constDive.agentsStatusNotInstalled")}
          </span>
        );
    }
  };

  const detailLabels = {
    remaining: t("constDive.agentsUsageRemaining"),
    savedResets: t("constDive.agentsSavedResets"),
    oauth: t("constDive.agentsAuthOauth"),
    apiKey: t("constDive.agentsAuthApiKey"),
    env: t("constDive.agentsAuthEnv"),
    disabled: t("constDive.agentsDisabled"),
  };

  const renderDetailsPanel = (agent: CliAgentInfo) => {
    if (expandedId !== agent.id) return null;
    const det = detailsById[agent.id];
    const isBusy = loadingDetailId === agent.id && !det;

    return (
      <div className="mb-2 rounded-xl bg-black/[0.03] dark:bg-[#191919] p-3 space-y-2.5">
        {isBusy ? (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-[#969696]">
              <Loader2 className="size-3.5 animate-spin" />
              <span>{t("constDive.agentsLoadingDetails")}</span>
            </div>
            <div className="h-14 rounded-xl bg-neutral-200/70 dark:bg-[#222222] animate-pulse" />
          </div>
        ) : det?.accounts && det.accounts.length > 0 ? (
          <div className="space-y-2">
            {det.accounts.map((acc, idx) => (
              <AccountDetailCard
                key={`${acc.provider}-${acc.accountLabel}-${idx}`}
                acc={acc}
                labels={detailLabels}
              />
            ))}
          </div>
        ) : (
          <p className="text-xs text-neutral-500 dark:text-[#969696] py-1">
            {det?.error || t("constDive.agentsNoAccounts")}
          </p>
        )}

        <div className="flex items-center justify-between gap-2 pt-0.5">
          <div className="text-[11px] text-neutral-500 dark:text-[#969696]">
            {det?.accounts && det.accounts.length > 0
              ? `${det.accounts.length} ${t("constDive.agentsAccountsCount")}`
              : ""}
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={loadingDetailId === agent.id}
              onClick={() => void fetchDetails(agent.id, true)}
              className={settingsButton}
            >
              <RefreshCw
                className={`size-3.5 ${loadingDetailId === agent.id ? "animate-spin" : ""}`}
              />
              <span>{t("constDive.agentsRefresh")}</span>
            </button>
            {agent.id !== "const-harness" && agent.installed && (
              <button
                type="button"
                onClick={() => void handleLogin(agent)}
                className={settingsPrimaryButton}
              >
                <LogIn className="size-3.5" />
                <span>{t("constDive.agentsAddAccount")}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="w-full min-w-0 space-y-6 pb-6">
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <h3 className="text-sm font-medium text-neutral-900 dark:text-white">
            {t("constDive.agentsTitle")}
          </h3>
          <p className="text-xs leading-relaxed text-neutral-500 dark:text-[#969696]">
            {t("constDive.agentsDesc")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshAgents(true)}
          disabled={loading}
          className={settingsButton}
        >
          <RefreshCw className={`size-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>{t("constDive.agentsRefresh")}</span>
        </button>
      </div>

      {/* Local Const Harness Workspace Bridge */}
      <SettingsSection title={t("constDive.agentsHarnessSection")}>
        <div>
          <div
            onClick={() =>
              harnessAgent && handleToggleExpand(harnessAgent)
            }
            className="cursor-pointer rounded-xl px-2 -mx-2 hover:bg-black/[0.03] dark:hover:bg-white/[0.03] transition-colors"
          >
            <SettingsRow
              label={harnessAgent?.name || "Const Harness"}
              hint={
                harnessAgent?.status === "connected"
                  ? t("constDive.agentsHarnessConnectedDesc")
                  : t("constDive.agentsHarnessOfflineDesc")
              }
            >
              <div className="flex items-center gap-2.5">
                {renderStatusBadge(
                  harnessAgent ?? {
                    id: "const-harness",
                    name: "Const Harness",
                    providerBrand: "const-router",
                    binary: "const-harness",
                    installPackage: "Const Harness Desktop",
                    installCommand: "",
                    loginCommand: "",
                    installed: true,
                    loggedIn: false,
                    status: "offline",
                  },
                )}
                {harnessAgent?.status === "connected" && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void window.electron?.constdive?.openHarnessSettings?.("general");
                    }}
                    className={settingsButton}
                  >
                    <ExternalLink className="size-3.5" />
                    <span>{t("constDive.agentsOpenHarness")}</span>
                  </button>
                )}
                {expandedId === "const-harness" ? (
                  <ChevronDown className="size-4 text-neutral-400 dark:text-[#969696]" />
                ) : (
                  <ChevronRight className="size-4 text-neutral-400 dark:text-[#969696]" />
                )}
              </div>
            </SettingsRow>
          </div>
          {harnessAgent && renderDetailsPanel(harnessAgent)}
        </div>
      </SettingsSection>

      {/* Terminal Coding CLI Agents */}
      <SettingsSection title={t("constDive.agentsCliSection")}>
        {loading && cliAgents.length === 0 ? (
          <div className="py-1">
            {[0, 1, 2, 3, 4].map((i) => (
              <AgentRowSkeleton key={i} />
            ))}
          </div>
        ) : (
          cliAgents.map((agent) => {
            const isBusy = installingId === agent.id;
            const clickable = agent.installed;
            const logo = (
              <BrandLogo
                provider={agent.providerBrand}
                className="size-4 text-neutral-900 dark:text-white"
              />
            );
            const subtitle = agent.installed
              ? [agent.version || agent.binary, agent.authHint].filter(Boolean).join(" · ")
              : agent.installCommand;

            return (
              <div key={agent.id}>
                <div
                  onClick={() => clickable && handleToggleExpand(agent)}
                  className={
                    clickable
                      ? "cursor-pointer rounded-xl px-2 -mx-2 hover:bg-black/[0.03] dark:hover:bg-white/[0.03] transition-colors"
                      : ""
                  }
                >
                  <SettingsRow label={agent.name} hint={subtitle}>
                    <div className="flex items-center gap-2.5">
                      <div className="size-7 rounded-lg bg-black/5 dark:bg-[#2b2b2b] flex items-center justify-center shrink-0">
                        {logo}
                      </div>
                      {renderStatusBadge(agent)}
                      {!agent.installed ? (
                        <button
                          type="button"
                          disabled={Boolean(installingId)}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleInstall(agent);
                          }}
                          className={settingsPrimaryButton}
                        >
                          {isBusy ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <Download className="size-3.5" />
                          )}
                          <span>
                            {isBusy
                              ? t("constDive.agentsInstalling")
                              : t("constDive.agentsInstall")}
                          </span>
                        </button>
                      ) : !agent.loggedIn ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleLogin(agent);
                          }}
                          className={settingsButton}
                        >
                          <LogIn className="size-3.5" />
                          <span>{t("constDive.agentsSignIn")}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleToggleExpand(agent);
                          }}
                          className={settingsButton}
                        >
                          <span>{t("constDive.agentsManage")}</span>
                        </button>
                      )}
                      {clickable &&
                        (expandedId === agent.id ? (
                          <ChevronDown className="size-4 text-neutral-400 dark:text-[#969696]" />
                        ) : (
                          <ChevronRight className="size-4 text-neutral-400 dark:text-[#969696]" />
                        ))}
                    </div>
                  </SettingsRow>
                </div>
                {renderDetailsPanel(agent)}
              </div>
            );
          })
        )}
      </SettingsSection>

      {/* Installer Console Output */}
      {installLog && (
        <SettingsSection
          title={`${t("constDive.agentsInstallLogTitle")}${installTargetName ? ` · ${installTargetName}` : ""}`}
        >
          <div className="py-2">
            <ScrollArea className="max-h-40 rounded-xl bg-black/5 p-3 dark:bg-[#161616]">
              <pre className="font-mono text-[11px] leading-relaxed text-neutral-800 dark:text-[#d4d4d4] whitespace-pre-wrap break-words">
                {installLog}
              </pre>
            </ScrollArea>
          </div>
        </SettingsSection>
      )}
    </div>
  );
}
