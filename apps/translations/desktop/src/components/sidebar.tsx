import type { CSSProperties } from "react";
import {
  Avatar,
  AvatarFallback,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ScrollArea,
  cn,
} from "@const/ui";
import {
  ArrowLeftRight,
  ChevronsUpDown,
  Clock,
  HardDriveDownload,
  Languages,
  LogIn,
  LogOut,
  Mic,
  Moon,
  PanelLeftClose,
  Shield,
  SlidersHorizontal,
  Subtitles,
  Sun,
} from "lucide-react";
import type { AppTheme } from "../lib/theme";
import type { SessionSnapshot } from "../vite-env";
import { TranslationsLogo } from "./translations-logo";

export type StudioView =
  | "text"
  | "live"
  | "conversation"
  | "overlay"
  | "history"
  | "providers"
  | "models";

interface SidebarProps {
  activeView: StudioView;
  onSelectView: (view: StudioView) => void;
  onCollapse: () => void;
  theme: AppTheme;
  onToggleTheme: () => void;
  session: SessionSnapshot;
  onSignOut: () => void;
  onSwitchAccount: () => void;
  onSignInFromOffline: () => void;
}

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

const TRANSLATE_ITEMS: Array<{
  id: StudioView;
  label: string;
  icon: typeof Languages;
}> = [
  { id: "text", label: "Text Translation", icon: Languages },
  { id: "live", label: "Live Interpreting", icon: Mic },
  { id: "conversation", label: "Face-to-Face", icon: ArrowLeftRight },
  { id: "overlay", label: "Audio & Screen OCR", icon: Subtitles },
];

const WORKSPACE_ITEMS: Array<{
  id: StudioView;
  label: string;
  icon: typeof Clock;
}> = [
  { id: "history", label: "History", icon: Clock },
  { id: "providers", label: "Providers & Keys", icon: SlidersHorizontal },
  { id: "models", label: "Local Models", icon: HardDriveDownload },
];

function getInitials(name?: string | null): string {
  if (!name?.trim()) return "C";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2 && parts[0]?.[0] && parts[1]?.[0]) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return name.trim().slice(0, 2).toUpperCase();
}

export function Sidebar({
  activeView,
  onSelectView,
  onCollapse,
  theme,
  onToggleTheme,
  session,
  onSignOut,
  onSwitchAccount,
  onSignInFromOffline,
}: SidebarProps) {
  const isAuthenticated = session.status === "authenticated";
  const displayName = isAuthenticated
    ? session.user?.name || "Const Account"
    : "Offline Mode";
  const displaySub = isAuthenticated
    ? session.user?.email || "Const Router Ready"
    : "Local & BYOK Only";

  return (
    <aside
      aria-label="Const Translations sidebar"
      className="w-[268px] h-full flex flex-col bg-white dark:bg-[#2b2b2b] rounded-[10px] border border-[#dedee2] dark:border-[#383838] select-none overflow-hidden"
    >
      {/* Top Brand Lockup & Collapse Button */}
      <div
        className="h-12 px-3.5 flex items-center justify-between shrink-0"
        style={DRAG_STYLE}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <TranslationsLogo size={20} variant="glyph" />
          <span className="text-[14px] font-medium tracking-tight text-[#161616] dark:text-white truncate">
            Const Translations
          </span>
        </div>
        <button
          type="button"
          style={NO_DRAG_STYLE}
          onClick={onCollapse}
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#383838] transition-colors cursor-pointer"
          title="Collapse sidebar"
          aria-label="Collapse sidebar"
        >
          <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Scrollable Navigation (Mandatory Radix ScrollArea + pr-3 gutter) */}
      <ScrollArea className="flex-1 min-h-0 px-2.5 pr-3">
        <nav aria-label="Workspace navigation" className="py-1.5 space-y-5">
          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#737373] dark:text-[#969696]">
              Translate
            </div>
            <div className="space-y-0.5">
              {TRANSLATE_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectView(item.id)}
                    className={cn(
                      "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer text-left",
                      active
                        ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white font-medium"
                        : "text-[#404040] dark:text-[#d4d4d4] hover:bg-[#f4f4f6]/70 dark:hover:bg-[#383838]/60 hover:text-[#161616] dark:hover:text-white font-normal",
                    )}
                  >
                    <Icon
                      className={cn(
                        "w-4 h-4 shrink-0",
                        active
                          ? "text-[#161616] dark:text-white"
                          : "text-[#737373] dark:text-[#969696]",
                      )}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#737373] dark:text-[#969696]">
              Workspace
            </div>
            <div className="space-y-0.5">
              {WORKSPACE_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeView === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectView(item.id)}
                    className={cn(
                      "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] transition-colors cursor-pointer text-left",
                      active
                        ? "bg-[#f4f4f6] dark:bg-[#383838] text-[#161616] dark:text-white font-medium"
                        : "text-[#404040] dark:text-[#d4d4d4] hover:bg-[#f4f4f6]/70 dark:hover:bg-[#383838]/60 hover:text-[#161616] dark:hover:text-white font-normal",
                    )}
                  >
                    <Icon
                      className={cn(
                        "w-4 h-4 shrink-0",
                        active
                          ? "text-[#161616] dark:text-white"
                          : "text-[#737373] dark:text-[#969696]",
                      )}
                      strokeWidth={1.75}
                    />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </nav>
      </ScrollArea>

      {/* Bottom Utility & Account Footer (Zero divider lines — spacing & fill only) */}
      <div className="p-2.5 pt-2 space-y-1.5 shrink-0">
        <button
          type="button"
          onClick={onToggleTheme}
          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-[12.5px] text-[#404040] dark:text-[#d4d4d4] hover:bg-[#f4f4f6] dark:hover:bg-[#383838] hover:text-[#161616] dark:hover:text-white transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2.5">
            {theme === "dark" ? (
              <Sun className="w-4 h-4 text-[#969696]" strokeWidth={1.75} />
            ) : (
              <Moon className="w-4 h-4 text-[#737373]" strokeWidth={1.75} />
            )}
            <span>{theme === "dark" ? "Light appearance" : "Dark appearance"}</span>
          </span>
        </button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-[#f4f4f6] dark:bg-[#222222] hover:bg-[#e8e8ec] dark:hover:bg-[#383838] transition-colors cursor-pointer text-left"
            >
              <Avatar className="h-7 w-7 rounded-lg shrink-0">
                <AvatarFallback className="rounded-lg bg-[#e2e2e4] dark:bg-[#383838] text-[#161616] dark:text-white text-[11px] font-medium">
                  {isAuthenticated ? (
                    getInitials(displayName)
                  ) : (
                    <Shield className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="text-[12.5px] font-medium text-[#161616] dark:text-white truncate">
                  {displayName}
                </div>
                <div className="text-[11px] text-[#737373] dark:text-[#969696] truncate">
                  {displaySub}
                </div>
              </div>
              <ChevronsUpDown
                className="w-3.5 h-3.5 text-[#737373] dark:text-[#969696] shrink-0"
                strokeWidth={1.75}
              />
            </button>
          </DropdownMenuTrigger>

          <DropdownMenuContent
            side="top"
            align="start"
            className="w-[244px] p-1.5 rounded-xl bg-white dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] shadow-none outline-none focus:outline-none"
          >
            {isAuthenticated ? (
              <div className="space-y-0.5">
                <DropdownMenuItem
                  onClick={onSwitchAccount}
                  className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Switch Const Account</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onSignOut}
                  className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#dc2626] dark:text-[#f87171] focus:bg-[#fef2f2] dark:focus:bg-[#2a1a1a] cursor-pointer gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Sign out</span>
                </DropdownMenuItem>
              </div>
            ) : (
              <div className="space-y-0.5">
                <DropdownMenuItem
                  onClick={onSignInFromOffline}
                  className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#161616] dark:text-white focus:bg-[#f4f4f6] dark:focus:bg-[#383838] cursor-pointer gap-2"
                >
                  <LogIn className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Sign in with Const Accounts</span>
                </DropdownMenuItem>
                <DropdownMenuItem
                  onClick={onSignOut}
                  className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#737373] dark:text-[#969696] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] cursor-pointer gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span>Return to sign-in screen</span>
                </DropdownMenuItem>
              </div>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
