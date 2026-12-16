import { useState, type CSSProperties } from "react";
import { ScrollArea } from "@const/ui";
import {
  ArrowLeftRight,
  Clock,
  Languages,
  Mic,
  PanelLeft,
  SlidersHorizontal,
  Subtitles,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import type {
  ProvidersStateSnapshot,
  SessionSnapshot,
  TranslationHistoryEntry,
} from "../vite-env";
import { HistoryView } from "./history-view";
import { ProvidersSettingsView } from "./providers-settings-view";
import type { StudioView } from "./sidebar";
import { TextTranslationView } from "./text-translation-view";
import { WindowControls } from "./window-controls";

interface MainWorkspaceProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  isSidebarOpen: boolean;
  onExpandSidebar: () => void;
  session: SessionSnapshot;
  providersState: ProvidersStateSnapshot | null;
  onProvidersStateChanged: (next: ProvidersStateSnapshot) => void;
}

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

const VIEW_ICONS: Record<StudioView, typeof Languages> = {
  text: Languages,
  live: Mic,
  conversation: ArrowLeftRight,
  overlay: Subtitles,
  history: Clock,
  providers: SlidersHorizontal,
};

export function MainWorkspace({
  activeView,
  onSelectView,
  isSidebarOpen,
  onExpandSidebar,
  session,
  providersState,
  onProvidersStateChanged,
}: MainWorkspaceProps) {
  const { t } = useI18n();
  const [loadedHistoryEntry, setLoadedHistoryEntry] =
    useState<TranslationHistoryEntry | null>(null);

  const meta = t.workspace.views[activeView];
  const Icon = VIEW_ICONS[activeView];

  function handleOpenHistoryEntry(entry: TranslationHistoryEntry) {
    setLoadedHistoryEntry(entry);
    onSelectView("text");
  }

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden rounded-[10px] bg-[#f8f8f8] dark:bg-[#161616] border border-[#dedee2] dark:border-[#282828] select-none">
      {/* Seamless Borderless Top Toolbar (Window controls only on top-right) */}
      <header
        className="h-11 px-4 flex items-center justify-between shrink-0"
        style={DRAG_STYLE}
      >
        <div className="flex items-center gap-2 min-w-0" style={NO_DRAG_STYLE}>
          {!isSidebarOpen && (
            <button
              type="button"
              onClick={onExpandSidebar}
              className="w-7 h-7 flex items-center justify-center rounded-md text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              title={t.workspace.expandSidebar}
              aria-label={t.workspace.expandSidebar}
            >
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}
          <h1 className="text-[14px] font-medium text-[#161616] dark:text-white truncate">
            {meta.title}
          </h1>
        </div>

        <div className="flex items-center shrink-0" style={NO_DRAG_STYLE}>
          <WindowControls />
        </div>
      </header>

      {/* Active Studio View */}
      {activeView === "text" ? (
        <TextTranslationView
          providersState={providersState}
          onProvidersStateChanged={onProvidersStateChanged}
          onOpenProviders={() => onSelectView("providers")}
          loadedEntry={loadedHistoryEntry}
          onConsumeLoadedEntry={() => setLoadedHistoryEntry(null)}
        />
      ) : activeView === "providers" ? (
        <ProvidersSettingsView
          providersState={providersState}
          onProvidersStateChanged={onProvidersStateChanged}
          session={session}
        />
      ) : activeView === "history" ? (
        <HistoryView onOpenEntry={handleOpenHistoryEntry} />
      ) : (
        <ScrollArea className="flex-1 min-h-0">
          <div className="min-h-full flex flex-col items-center justify-center px-6 py-12">
            <div className="flex flex-col items-center text-center max-w-md mx-auto">
              <div
                aria-hidden="true"
                className="w-12 h-12 rounded-2xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border border-[#dedee2] dark:border-[#383838] flex items-center justify-center text-[#404040] dark:text-[#d4d4d4]"
              >
                <Icon className="w-5 h-5" strokeWidth={1.6} />
              </div>

              <h2 className="mt-5 text-[20px] font-medium tracking-tight text-[#161616] dark:text-white">
                {meta.heading}
              </h2>

              <p className="mt-2.5 text-[14px] leading-relaxed text-[#737373] dark:text-[#969696]">
                {meta.description}
              </p>
            </div>
          </div>
        </ScrollArea>
      )}
    </main>
  );
}
