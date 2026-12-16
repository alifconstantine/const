import type { CSSProperties } from "react";
import { ScrollArea } from "@const/ui";
import {
  ArrowLeftRight,
  Clock,
  HardDriveDownload,
  Languages,
  Mic,
  PanelLeft,
  SlidersHorizontal,
  Subtitles,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import type { StudioView } from "./sidebar";
import { WindowControls } from "./window-controls";

interface MainWorkspaceProps {
  activeView: StudioView;
  isSidebarOpen: boolean;
  onExpandSidebar: () => void;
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
  models: HardDriveDownload,
};

export function MainWorkspace({
  activeView,
  isSidebarOpen,
  onExpandSidebar,
}: MainWorkspaceProps) {
  const { t } = useI18n();
  const meta = t.workspace.views[activeView];
  const Icon = VIEW_ICONS[activeView];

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

      {/* Main Content Viewport (Mandatory Radix ScrollArea) */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="min-h-full flex flex-col items-center justify-center px-6 py-12">
          <div className="w-full max-w-2xl">
            {/* Primary Studio Empty / Shell State (No milestone or status badges) */}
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

            {/* Structural Preview Surface for Text Translation Shell */}
            {activeView === "text" && (
              <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-4 min-h-[168px] flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-lg bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[12px] font-medium text-[#404040] dark:text-[#d4d4d4]">
                      {t.workspace.autoDetect}
                    </span>
                    <span className="text-[11px] font-medium text-[#737373] dark:text-[#969696]">
                      {t.workspace.sourceLabel}
                    </span>
                  </div>
                  <p className="text-[13px] text-[#a3a3a3] dark:text-[#5d5d5d]">
                    {t.workspace.sourcePlaceholder}
                  </p>
                </div>

                <div className="rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-4 min-h-[168px] flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-lg bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[12px] font-medium text-[#161616] dark:text-white">
                      {t.workspace.targetSample}
                    </span>
                    <span className="text-[11px] font-medium text-[#737373] dark:text-[#969696]">
                      {t.workspace.targetLabel}
                    </span>
                  </div>
                  <p className="text-[14px] text-[#737373] dark:text-[#969696]">
                    {t.workspace.targetPlaceholder}
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </ScrollArea>
    </main>
  );
}
