import type { CSSProperties } from "react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  ScrollArea,
  cn,
} from "@const/ui";
import {
  ArrowLeftRight,
  Check,
  ChevronsUpDown,
  Clock,
  Globe,
  HardDriveDownload,
  Languages,
  LogOut,
  Mic,
  Monitor,
  Moon,
  PanelLeftClose,
  Settings,
  SlidersHorizontal,
  Subtitles,
  Sun,
  ZoomIn,
} from "lucide-react";
import { useI18n } from "../lib/i18n";
import type { AppTheme, InterfaceZoom } from "../lib/theme";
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
  onSelectTheme: (theme: AppTheme) => void;
  zoom: InterfaceZoom;
  zoomOptions: readonly InterfaceZoom[];
  onSelectZoom: (zoom: InterfaceZoom) => void;
  session: SessionSnapshot;
  onSignOut: () => void;
  onSwitchAccount: () => void;
}

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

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
  onSelectTheme,
  zoom,
  zoomOptions,
  onSelectZoom,
  session,
  onSignOut,
  onSwitchAccount,
}: SidebarProps) {
  const { language, setLanguage, t, supportedLanguages } = useI18n();

  const translateItems: Array<{
    id: StudioView;
    label: string;
    icon: typeof Languages;
  }> = [
    { id: "text", label: t.sidebar.navText, icon: Languages },
    { id: "live", label: t.sidebar.navLive, icon: Mic },
    { id: "conversation", label: t.sidebar.navConversation, icon: ArrowLeftRight },
    { id: "overlay", label: t.sidebar.navOverlay, icon: Subtitles },
  ];

  const workspaceItems: Array<{
    id: StudioView;
    label: string;
    icon: typeof Clock;
  }> = [
    { id: "history", label: t.sidebar.navHistory, icon: Clock },
    { id: "providers", label: t.sidebar.navProviders, icon: SlidersHorizontal },
    { id: "models", label: t.sidebar.navModels, icon: HardDriveDownload },
  ];

  const displayName = session.user?.name || t.sidebar.fallbackAccountName;
  const displayEmail = session.user?.email ?? null;
  const avatarUrl = session.user?.image ?? undefined;

  return (
    <aside
      aria-label={t.sidebar.ariaLabel}
      className="w-[268px] h-full flex flex-col bg-white dark:bg-[#2b2b2b] rounded-[10px] border border-[#dedee2] dark:border-[#383838] select-none overflow-hidden"
    >
      {/* Top Brand Lockup & Collapse Button */}
      <div
        className="h-12 px-3.5 flex items-center justify-between shrink-0"
        style={DRAG_STYLE}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <TranslationsLogo size={26} />
          <span className="text-[14px] font-medium tracking-tight text-[#161616] dark:text-white truncate">
            Const Translations
          </span>
        </div>
        <button
          type="button"
          style={NO_DRAG_STYLE}
          onClick={onCollapse}
          className="w-7 h-7 flex items-center justify-center rounded-md text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#383838] transition-colors cursor-pointer"
          title={t.sidebar.collapse}
          aria-label={t.sidebar.collapse}
        >
          <PanelLeftClose className="w-4 h-4" strokeWidth={1.75} />
        </button>
      </div>

      {/* Scrollable Navigation (Mandatory Radix ScrollArea + pr-3 gutter) */}
      <ScrollArea className="flex-1 min-h-0 px-2.5 pr-3">
        <nav aria-label={t.sidebar.navAriaLabel} className="py-1.5 space-y-5">
          <div>
            <div className="px-2.5 pb-1.5 text-[11px] font-medium tracking-wide text-[#737373] dark:text-[#969696]">
              {t.sidebar.sectionTranslate}
            </div>
            <div className="space-y-0.5">
              {translateItems.map((item) => {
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
              {t.sidebar.sectionWorkspace}
            </div>
            <div className="space-y-0.5">
              {workspaceItems.map((item) => {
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

      {/* Bottom Const Account Menu (Const Harness layout without Remote Control) */}
      <div className="p-2.5 pt-2 shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xl bg-[#f4f4f6] dark:bg-[#222222] hover:bg-[#e8e8ec] dark:hover:bg-[#383838] transition-colors cursor-pointer text-left"
            >
              <Avatar className="h-7 w-7 rounded-full shrink-0">
                {avatarUrl && (
                  <AvatarImage
                    src={avatarUrl}
                    alt={displayName}
                    referrerPolicy="no-referrer"
                    className="object-cover"
                  />
                )}
                <AvatarFallback className="rounded-full bg-[#e2e2e4] dark:bg-[#383838] text-[#161616] dark:text-white text-[11px] font-medium">
                  {getInitials(displayName)}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1 min-w-0">
                <div className="text-[12.5px] font-medium text-[#161616] dark:text-white truncate">
                  {displayName}
                </div>
                {displayEmail && (
                  <div className="text-[11px] text-[#737373] dark:text-[#969696] truncate">
                    {displayEmail}
                  </div>
                )}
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
            <div className="space-y-0.5">
              <DropdownMenuItem
                onClick={() => onSelectView("providers")}
                className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2"
              >
                <Settings className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{t.sidebar.menuSettings}</span>
              </DropdownMenuItem>

              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2">
                  <Globe className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span className="flex-1">{t.sidebar.menuLanguage}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-44 p-1.5 rounded-xl bg-white dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] shadow-none outline-none focus:outline-none">
                  {supportedLanguages.map((item) => (
                    <DropdownMenuItem
                      key={item.code}
                      onClick={() => setLanguage(item.code)}
                      className="rounded-lg px-2.5 py-1.5 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer justify-between"
                    >
                      <span>{item.name}</span>
                      {language === item.code && (
                        <Check className="w-3.5 h-3.5 text-[#161616] dark:text-white" strokeWidth={2} />
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>

              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2">
                  {theme === "system" ? (
                    <Monitor className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : theme === "light" ? (
                    <Sun className="w-3.5 h-3.5" strokeWidth={1.75} />
                  ) : (
                    <Moon className="w-3.5 h-3.5" strokeWidth={1.75} />
                  )}
                  <span className="flex-1">{t.sidebar.menuTheme}</span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-40 p-1.5 rounded-xl bg-white dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] shadow-none outline-none focus:outline-none">
                  {(
                    [
                      { id: "system", label: t.sidebar.themeSystem, icon: Monitor },
                      { id: "light", label: t.sidebar.themeLight, icon: Sun },
                      { id: "dark", label: t.sidebar.themeDark, icon: Moon },
                    ] as const
                  ).map((option) => {
                    const ThemeIcon = option.icon;
                    return (
                      <DropdownMenuItem
                        key={option.id}
                        onClick={() => onSelectTheme(option.id)}
                        className="rounded-lg px-2.5 py-1.5 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer justify-between"
                      >
                        <span className="flex items-center gap-2">
                          <ThemeIcon className="w-3.5 h-3.5" strokeWidth={1.75} />
                          <span>{option.label}</span>
                        </span>
                        {theme === option.id && (
                          <Check className="w-3.5 h-3.5 text-[#161616] dark:text-white" strokeWidth={2} />
                        )}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>

              <DropdownMenuSub>
                <DropdownMenuSubTrigger className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2">
                  <ZoomIn className="w-3.5 h-3.5" strokeWidth={1.75} />
                  <span className="flex-1">{t.sidebar.menuZoom}</span>
                  <span className="text-[11px] text-[#737373] dark:text-[#969696] tabular-nums mr-1">
                    {zoom}%
                  </span>
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-32 p-1.5 rounded-xl bg-white dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] shadow-none outline-none focus:outline-none">
                  {zoomOptions.map((option) => (
                    <DropdownMenuItem
                      key={option}
                      onClick={() => onSelectZoom(option)}
                      className="rounded-lg px-2.5 py-1.5 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer justify-between tabular-nums"
                    >
                      <span>{option}%</span>
                      {zoom === option && (
                        <Check className="w-3.5 h-3.5 text-[#161616] dark:text-white" strokeWidth={2} />
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
            </div>

            <div className="mt-1.5 pt-1.5 space-y-0.5">
              <DropdownMenuItem
                onClick={onSwitchAccount}
                className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer gap-2"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{t.sidebar.menuSwitchAccount}</span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onClick={onSignOut}
                className="rounded-lg px-2.5 py-2 text-[12.5px] text-[#dc2626] dark:text-[#f87171] focus:bg-[#fef2f2] dark:focus:bg-[#2a1a1a] cursor-pointer gap-2"
              >
                <LogOut className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{t.sidebar.menuSignOut}</span>
              </DropdownMenuItem>
            </div>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </aside>
  );
}
