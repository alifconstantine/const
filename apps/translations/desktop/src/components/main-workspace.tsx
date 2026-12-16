import type { CSSProperties } from "react";
import { ScrollArea, cn } from "@const/ui";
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
import type { SessionSnapshot } from "../vite-env";
import type { StudioView } from "./sidebar";
import { WindowControls } from "./window-controls";

interface MainWorkspaceProps {
  activeView: StudioView;
  isSidebarOpen: boolean;
  onExpandSidebar: () => void;
  session: SessionSnapshot;
}

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

const VIEW_META: Record<
  StudioView,
  {
    title: string;
    heading: string;
    description: string;
    icon: typeof Languages;
    badge: string;
  }
> = {
  text: {
    title: "Text Translation",
    heading: "Real-time text workbench ready",
    description:
      "Streaming multilingual text translation, clipboard quick-translate, glossary enforcement, and speech playback will connect here in the next milestone.",
    icon: Languages,
    badge: "Milestone 2",
  },
  live: {
    title: "Live Interpreting",
    heading: "Simultaneous voice canvas ready",
    description:
      "Canonical 16 kHz microphone capture, multi-target captions, and real-time speech output across Gemini Live, OpenAI Realtime, and Const Hybrid pipelines.",
    icon: Mic,
    badge: "Milestone 3",
  },
  conversation: {
    title: "Face-to-Face",
    heading: "Two-way turn-taking ready",
    description:
      "Split-panel bilingual conversation with single-session turn tracking and dual-track subtitle export.",
    icon: ArrowLeftRight,
    badge: "Milestone 3",
  },
  overlay: {
    title: "Audio & Screen OCR",
    heading: "Background captions and OCR replace ready",
    description:
      "System audio loopback and region-watched screen subtitle replacement with click-through floating overlays.",
    icon: Subtitles,
    badge: "Milestone 4",
  },
  history: {
    title: "History",
    heading: "No archived sessions yet",
    description:
      "Completed sessions will be stored locally in SQLite with full-text search, audio seek, and SRT/VTT export.",
    icon: Clock,
    badge: "Milestone 2–3",
  },
  providers: {
    title: "Providers & Keys",
    heading: "Const Router and BYOK vault ready",
    description:
      "Your Const Account session connects directly to Const Router, alongside OS-encrypted BYOK slots for Gemini, OpenAI, Grok, Deepgram, OpenRouter, and ElevenLabs.",
    icon: SlidersHorizontal,
    badge: "Vault Armed",
  },
  models: {
    title: "Local Models",
    heading: "Lightweight on-device packs planned",
    description:
      "Download & Play packs powered by sherpa-onnx (Silero VAD, Zipformer, SenseVoice, Piper, KittenTTS 2 Mini, and Supertonic) for low-spec CPUs.",
    icon: HardDriveDownload,
    badge: "Milestone 5",
  },
};

export function MainWorkspace({
  activeView,
  isSidebarOpen,
  onExpandSidebar,
  session,
}: MainWorkspaceProps) {
  const meta = VIEW_META[activeView];
  const Icon = meta.icon;
  const isAuthenticated = session.status === "authenticated";

  return (
    <main className="flex-1 min-w-0 h-full flex flex-col overflow-hidden rounded-[10px] bg-[#f8f8f8] dark:bg-[#161616] border border-[#dedee2] dark:border-[#282828] select-none">
      {/* Seamless Borderless Top Toolbar (Zero border-b) */}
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
              title="Expand sidebar"
              aria-label="Expand sidebar"
            >
              <PanelLeft className="w-4 h-4" strokeWidth={1.75} />
            </button>
          )}
          <h1 className="text-[14px] font-medium text-[#161616] dark:text-white truncate">
            {meta.title}
          </h1>
        </div>

        <div className="flex items-center gap-3 shrink-0" style={NO_DRAG_STYLE}>
          <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-[#f4f4f6] dark:bg-[#1b1b1b] border border-[#e5e5e8] dark:border-[#2e2e2e] text-[12px] font-medium text-[#404040] dark:text-[#d4d4d4]">
            <span
              className={cn(
                "w-1.5 h-1.5 rounded-full",
                isAuthenticated ? "bg-[#22c55e]" : "bg-[#969696]",
              )}
            />
            <span>{isAuthenticated ? "Const Account" : "Offline Mode"}</span>
          </div>
          <WindowControls />
        </div>
      </header>

      {/* Main Content Viewport (Mandatory Radix ScrollArea) */}
      <ScrollArea className="flex-1 min-h-0">
        <div className="min-h-full flex flex-col items-center justify-center px-6 py-12">
          <div className="w-full max-w-2xl">
            {/* Primary Studio Empty / Shell State */}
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

              <div className="mt-6 inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12px] font-medium text-[#404040] dark:text-[#d4d4d4] tabular-nums">
                <span className="w-1.5 h-1.5 rounded-full bg-[#0066ff]" />
                <span>{meta.badge}</span>
              </div>
            </div>

            {/* Structural Preview Surface for Text Translation Shell */}
            {activeView === "text" && (
              <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-4 min-h-[168px] flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-lg bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[12px] font-medium text-[#404040] dark:text-[#d4d4d4]">
                      Auto Detect
                    </span>
                    <span className="text-[11px] font-medium text-[#737373] dark:text-[#969696]">
                      Source
                    </span>
                  </div>
                  <p className="text-[13px] text-[#a3a3a3] dark:text-[#5d5d5d]">
                    Source text input surface will activate once translation core is wired.
                  </p>
                </div>

                <div className="rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-4 min-h-[168px] flex flex-col justify-between">
                  <div className="flex items-center justify-between">
                    <span className="px-2.5 py-1 rounded-lg bg-[#f4f4f6] dark:bg-[#2b2b2b] text-[12px] font-medium text-[#161616] dark:text-white">
                      Indonesian (ID)
                    </span>
                    <span className="text-[11px] font-medium text-[#737373] dark:text-[#969696]">
                      Target
                    </span>
                  </div>
                  <p className="text-[14px] text-[#737373] dark:text-[#969696]">
                    Crisp translated output will stream here.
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
