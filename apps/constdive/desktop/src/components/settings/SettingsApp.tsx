import { useCallback, useEffect, useState } from "react";
import { ScrollArea, cn } from "@const/ui";
import {
  Activity,
  Bot,
  LayoutGrid,
  Mic,
  Minus,
  MousePointerClick,
  PanelTop,
  Sliders,
  Square,
  User,
  X,
} from "lucide-react";
import {
  createDefaultConstDiveConfig,
  type ConstDiveConfig,
  type NotchSnapshot,
} from "../../../electron/constdive/types";
import { useTranslation, type SupportedLanguage } from "../../lib/i18n";
import {
  ConstDiveAccountSettings,
  ConstDiveActivitiesSettings,
  ConstDiveAgentsSettings,
  ConstDiveAppearanceSettings,
  ConstDiveModulesSettings,
  ConstDiveOverviewSettings,
  ConstDiveSkydiveSettings,
  ConstDiveVoiceSettings,
} from "./constdive";

type SettingsTabId =
  | "overview"
  | "skydive"
  | "voice"
  | "constdive-notch"
  | "constdive-activities"
  | "constdive-modules"
  | "agents"
  | "account";

function normalizeTab(raw?: string): SettingsTabId {
  switch (raw) {
    case "skydive":
      return "skydive";
    case "voice":
      return "voice";
    case "notch":
    case "constdive-notch":
      return "constdive-notch";
    case "activities":
    case "constdive-activities":
      return "constdive-activities";
    case "modules":
    case "constdive-modules":
      return "constdive-modules";
    case "agents":
      return "agents";
    case "account":
    case "profile":
      return "account";
    default:
      return "overview";
  }
}

export default function SettingsApp({ initialTab = "overview" }: { initialTab?: string }) {
  const { t, setLanguage } = useTranslation();
  const [activeTab, setActiveTab] = useState<SettingsTabId>(() => normalizeTab(initialTab));
  const [config, setConfig] = useState<ConstDiveConfig>(() => createDefaultConstDiveConfig());
  const [snapshot, setSnapshot] = useState<NotchSnapshot | null>(null);
  const [skydiveEnabled, setSkydiveEnabled] = useState(false);
  const [dark, setDark] = useState(true);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    const api = window.electron?.constdive;
    if (!api) return;
    let cancelled = false;

    void api.getConfig?.().then((cfg) => {
      if (!cancelled && cfg) setConfig(cfg);
    });
    void api.getSnapshot?.().then((snap) => {
      if (!cancelled && snap) {
        setSnapshot(snap);
        setDark(snap.theme === "dark");
        if (snap.language) {
          setLanguage(snap.language as SupportedLanguage);
        }
      }
    });
    void api.windowIsMaximized?.().then((m) => {
      if (!cancelled && typeof m === "boolean") setMaximized(m);
    });

    const offCfg = api.onConfigUpdated?.((cfg) => {
      if (!cancelled && cfg) setConfig(cfg);
    });
    const offSnap = api.onSnapshot?.((snap) => {
      if (!cancelled && snap) {
        setSnapshot(snap);
        setDark(snap.theme === "dark");
      }
    });
    const offTheme = api.onThemeUpdated?.((theme) => {
      if (!cancelled) setDark(theme === "dark");
    });
    const offLang = api.onLanguageUpdated?.((lang) => {
      if (!cancelled) setLanguage(lang as SupportedLanguage);
    });
    const offTab = api.onOpenSettingsTab?.((tab) => {
      if (!cancelled && tab) setActiveTab(normalizeTab(tab));
    });
    const offMax = api.onSettingsMaximized?.((m) => {
      if (!cancelled) setMaximized(Boolean(m));
    });

    const skyApi = window.electron?.skydive;
    void skyApi?.getConfig?.().then((cfg) => {
      if (!cancelled && cfg) setSkydiveEnabled(Boolean(cfg.enabled));
    });
    const offSkyCfg = skyApi?.onConfigUpdated?.((cfg) => {
      if (!cancelled && cfg) setSkydiveEnabled(Boolean(cfg.enabled));
    });

    return () => {
      cancelled = true;
      offCfg?.();
      offSnap?.();
      offTheme?.();
      offLang?.();
      offTab?.();
      offMax?.();
      offSkyCfg?.();
    };
  }, [setLanguage]);

  const handleUpdateConfig = useCallback(async (patch: Partial<ConstDiveConfig>) => {
    const next = await window.electron?.constdive?.updateConfig?.(patch);
    if (next) setConfig(next);
  }, []);

  const handleRefreshSensors = useCallback(async () => {
    await window.electron?.constdive?.refreshSensors?.();
  }, []);

  const navItems: ReadonlyArray<{
    id: SettingsTabId;
    label: string;
    icon: typeof Sliders;
  }> = [
    { id: "overview", label: t("constDive.navTitle"), icon: Sliders },
    { id: "skydive", label: t("constDive.navSkydive"), icon: MousePointerClick },
    { id: "voice", label: t("constDive.navVoice"), icon: Mic },
    { id: "constdive-notch", label: t("constDive.navAppearance"), icon: PanelTop },
    { id: "constdive-activities", label: t("constDive.navActivities"), icon: Activity },
    { id: "constdive-modules", label: t("constDive.navModules"), icon: LayoutGrid },
    { id: "agents", label: t("constDive.navAgents"), icon: Bot },
    { id: "account", label: t("constDive.navAccount"), icon: User },
  ];

  const activeTitle = navItems.find((n) => n.id === activeTab)?.label || "ConstDive";

  return (
    <div className="h-full w-full flex bg-[#ffffff] dark:bg-[#161616] text-[#262626] dark:text-[#d4d4d4] select-none font-sans">
      {/* Left Sidebar */}
      <aside className="w-[220px] h-full flex flex-col shrink-0 bg-[#f8f9fa] dark:bg-[#222222] p-3">
        <div
          className="h-9 px-2.5 flex items-center gap-2 shrink-0"
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        >
          <img
            src="./constdive-logo-light-transparent.svg"
            alt="ConstDive"
            className="size-4 dark:hidden"
          />
          <img
            src="./constdive-logo-dark-transparent.svg"
            alt="ConstDive"
            className="size-4 hidden dark:block"
          />
          <span className="text-sm font-semibold tracking-tight text-neutral-900 dark:text-white">
            ConstDive
          </span>
        </div>

        <ScrollArea className="flex-1 min-h-0 mt-2" scrollBarClassName="w-2">
          <div className="flex flex-col gap-0.5 pr-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "w-full flex items-center gap-2.5 px-3 py-2 rounded-[8px] text-xs font-medium transition-colors cursor-pointer text-left outline-none",
                    isActive
                      ? "bg-neutral-200/80 dark:bg-[#383838] text-neutral-900 dark:text-white"
                      : "text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white hover:bg-neutral-200/50 dark:hover:bg-white/5",
                  )}
                >
                  <Icon
                    className={cn(
                      "size-4 shrink-0",
                      isActive
                        ? "text-neutral-900 dark:text-white"
                        : "text-neutral-500 dark:text-[#969696]",
                    )}
                  />
                  <span className="truncate flex-1">{item.label}</span>
                  {(item.id === "overview" || item.id === "skydive") && (
                    <span
                      className={cn(
                        "size-1.5 rounded-full shrink-0",
                        (item.id === "overview" ? config.enabled : skydiveEnabled)
                          ? "bg-emerald-500"
                          : "bg-neutral-400 dark:bg-[#5d5d5d]",
                      )}
                      aria-hidden="true"
                    />
                  )}
                </button>
              );
            })}
          </div>
        </ScrollArea>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 h-full flex flex-col">
        {/* Frameless Titlebar + Window Controls */}
        <header
          className="h-11 px-6 flex items-center justify-between shrink-0"
          style={{ WebkitAppRegion: "drag" } as React.CSSProperties}
        >
          <h1 className="text-sm font-medium text-neutral-900 dark:text-white truncate">
            {activeTitle}
          </h1>
          <div
            className="flex items-center gap-1"
            style={{ WebkitAppRegion: "no-drag" } as React.CSSProperties}
          >
            <button
              type="button"
              onClick={() => void window.electron?.constdive?.windowMinimize?.()}
              className="size-7 rounded-md inline-flex items-center justify-center text-neutral-500 hover:text-neutral-900 hover:bg-black/5 dark:text-[#969696] dark:hover:text-white dark:hover:bg-white/5 transition-colors cursor-pointer outline-none"
              aria-label="Minimize"
            >
              <Minus className="size-3.5" />
            </button>
            <button
              type="button"
              onClick={() => void window.electron?.constdive?.windowMaximize?.()}
              className="size-7 rounded-md inline-flex items-center justify-center text-neutral-500 hover:text-neutral-900 hover:bg-black/5 dark:text-[#969696] dark:hover:text-white dark:hover:bg-white/5 transition-colors cursor-pointer outline-none"
              aria-label={maximized ? "Restore" : "Maximize"}
            >
              <Square className="size-3" />
            </button>
            <button
              type="button"
              onClick={() => void window.electron?.constdive?.windowClose?.()}
              className="size-7 rounded-md inline-flex items-center justify-center text-neutral-500 hover:text-neutral-900 hover:bg-black/5 dark:text-[#969696] dark:hover:text-white dark:hover:bg-white/5 transition-colors cursor-pointer outline-none"
              aria-label="Close"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </header>

        <ScrollArea className="flex-1 min-h-0 px-6">
          <div className="max-w-2xl py-2">
            {activeTab === "overview" && (
              <ConstDiveOverviewSettings
                config={config}
                snapshot={snapshot}
                onUpdate={handleUpdateConfig}
                onNavigate={(tab) => setActiveTab(tab)}
                onRefreshSensors={handleRefreshSensors}
              />
            )}
            {activeTab === "skydive" && <ConstDiveSkydiveSettings />}
            {activeTab === "voice" && <ConstDiveVoiceSettings />}
            {activeTab === "constdive-notch" && (
              <ConstDiveAppearanceSettings
                config={config}
                onUpdate={handleUpdateConfig}
              />
            )}
            {activeTab === "constdive-activities" && (
              <ConstDiveActivitiesSettings
                config={config}
                snapshot={snapshot}
                onUpdate={handleUpdateConfig}
                onRefreshSensors={handleRefreshSensors}
              />
            )}
            {activeTab === "constdive-modules" && (
              <ConstDiveModulesSettings
                config={config}
                onUpdate={handleUpdateConfig}
              />
            )}
            {activeTab === "agents" && <ConstDiveAgentsSettings />}
            {activeTab === "account" && <ConstDiveAccountSettings />}
          </div>
        </ScrollArea>
      </main>
    </div>
  );
}
