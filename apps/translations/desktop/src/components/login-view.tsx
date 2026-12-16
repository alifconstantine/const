import { useState, type CSSProperties, type FormEvent } from "react";
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@const/ui";
import { Check, ChevronDown, Globe, Loader2, LogIn, Moon, Sun } from "lucide-react";
import authArt from "../assets/auth-art.jpg";
import { useI18n } from "../lib/i18n";
import type { ResolvedTheme } from "../lib/theme";
import {
  cancelConstLogin,
  startConstLogin,
  submitManualConstToken,
} from "../lib/desktop-client";
import type { SessionSnapshot } from "../vite-env";
import { TranslationsLogo } from "./translations-logo";
import { WindowControls } from "./window-controls";

interface LoginViewProps {
  resolvedTheme: ResolvedTheme;
  onToggleTheme: () => void;
  onSessionUpdated: (snapshot: SessionSnapshot) => void;
}

const DRAG_STYLE = { WebkitAppRegion: "drag" } as CSSProperties;
const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

export function LoginView({
  resolvedTheme,
  onToggleTheme,
  onSessionUpdated,
}: LoginViewProps) {
  const { language, setLanguage, t, supportedLanguages } = useI18n();
  const [isWaitingAuth, setIsWaitingAuth] = useState(false);
  const [showManualInput, setShowManualInput] = useState(false);
  const [manualToken, setManualToken] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const activeLanguageLabel =
    supportedLanguages.find((item) => item.code === language)?.name ?? "English";

  async function handleSignIn() {
    setErrorMessage(null);
    setIsWaitingAuth(true);
    const res = await startConstLogin();
    if (!res.ok) {
      setIsWaitingAuth(false);
      setErrorMessage(res.error ?? t.login.launchError);
    }
  }

  async function handleCancel() {
    await cancelConstLogin();
    setIsWaitingAuth(false);
    setShowManualInput(false);
    setManualToken("");
    setErrorMessage(null);
  }

  async function handleManualSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage(null);
    const res = await submitManualConstToken(manualToken);
    if (!res.ok) {
      setErrorMessage(res.error ?? t.login.invalidToken);
      return;
    }
    setIsWaitingAuth(false);
    setShowManualInput(false);
    setManualToken("");
    if (res.session) {
      onSessionUpdated(res.session);
    }
  }

  return (
    <div className="h-full max-h-full w-full overflow-hidden flex flex-col bg-[#f8f8f8] dark:bg-[#161616] text-[#161616] dark:text-[#d4d4d4] select-none">
      {/* Frameless Top Titlebar */}
      <header
        className="h-9 w-full shrink-0 flex items-center justify-between px-3 z-50"
        style={DRAG_STYLE}
      >
        <div className="flex-1 h-full" />
        <WindowControls />
      </header>

      {/* Split Content Area */}
      <div className="flex-1 min-h-0 w-full overflow-hidden flex">
        {/* Left Column: Sign-in Card */}
        <div className="flex h-full w-full flex-col justify-between p-6 sm:p-8 lg:p-10 lg:w-1/2 overflow-hidden">
          {/* Full Brand Lockup (No pill surround) */}
          <div className="flex items-center gap-3 shrink-0">
            <TranslationsLogo size={30} />
            <span className="text-[18px] font-medium tracking-tight text-[#161616] dark:text-white">
              {t.login.brandPrefix} {t.login.brandProduct}
            </span>
          </div>

          {/* Center Sign-in Form (Mandatory Const Account Authentication) */}
          <div className="my-auto mx-auto w-full max-w-sm shrink-0 py-2">
            <h1 className="font-serif text-3xl font-normal tracking-tight text-[#161616] dark:text-white sm:text-4xl">
              {t.login.welcomeTitle}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-[#737373] dark:text-[#969696]">
              {t.login.welcomeDesc}
            </p>

            {errorMessage && (
              <div
                role="alert"
                className="mt-5 px-3.5 py-2.5 rounded-xl bg-[#fef2f2] dark:bg-[#2a1a1a] border border-[#fecaca] dark:border-[#4c2424] text-xs text-[#dc2626] dark:text-[#f87171]"
              >
                {errorMessage}
              </div>
            )}

            <div className="mt-7 space-y-3">
              {!isWaitingAuth ? (
                <Button
                  type="button"
                  size="lg"
                  onClick={() => void handleSignIn()}
                  className="w-full h-12 rounded-xl text-sm font-medium gap-2 bg-[#161616] hover:bg-[#2b2b2b] text-white dark:bg-white dark:hover:bg-[#e5e5e5] dark:text-[#161616] cursor-pointer transition-colors"
                >
                  <LogIn className="h-4 w-4" strokeWidth={1.75} />
                  <span>{t.login.signInButton}</span>
                </Button>
              ) : (
                <div className="space-y-3">
                  <div className="w-full h-12 rounded-xl text-sm font-medium gap-2.5 flex items-center justify-center bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[#737373] dark:text-[#969696] select-none cursor-wait">
                    <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
                    <span>{t.login.waitingAuth}</span>
                  </div>

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => void handleCancel()}
                    className="w-full h-11 rounded-xl text-sm font-medium border-[#e2e2e4] dark:border-[#383838] bg-[#f4f4f6] dark:bg-[#2b2b2b] hover:bg-[#e8e8ec] dark:hover:bg-[#383838] text-[#404040] dark:text-[#d4d4d4] hover:text-[#161616] dark:hover:text-white cursor-pointer transition-colors"
                  >
                    {t.login.cancel}
                  </Button>

                  <div className="pt-1 text-center">
                    {!showManualInput ? (
                      <button
                        type="button"
                        onClick={() => setShowManualInput(true)}
                        className="text-xs text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white underline underline-offset-4 cursor-pointer transition-colors"
                      >
                        {t.login.troubleManual}
                      </button>
                    ) : (
                      <form
                        onSubmit={(e) => void handleManualSubmit(e)}
                        className="space-y-2 text-left mt-2 p-3 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838]"
                      >
                        <label
                          htmlFor="manual-const-token"
                          className="block text-[11px] font-medium text-[#737373] dark:text-[#969696]"
                        >
                          {t.login.pasteTokenLabel}
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="manual-const-token"
                            type="password"
                            value={manualToken}
                            onChange={(e) => setManualToken(e.target.value)}
                            placeholder={t.login.tokenPlaceholder}
                            autoComplete="off"
                            className="flex-1 h-9 px-3 text-xs bg-[#f4f4f6] dark:bg-[#2b2b2b] border border-[#e2e2e4] dark:border-[#383838] rounded-lg text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373] dark:focus:border-[#969696]"
                          />
                          <Button
                            type="submit"
                            size="sm"
                            className="h-9 px-3 text-xs rounded-lg bg-[#161616] text-white dark:bg-white dark:text-[#161616]"
                          >
                            {t.login.verify}
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bottom Footer: Language Selector & Theme Switch */}
          <div className="flex items-center justify-between pt-4 text-xs text-[#737373] dark:text-[#969696] shrink-0">
            <div className="flex items-center gap-2" style={NO_DRAG_STYLE}>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="flex items-center gap-1.5 rounded-lg border border-[#e2e2e4] dark:border-[#383838] bg-[#ffffff] dark:bg-[#1b1b1b] hover:bg-[#f4f4f6] dark:hover:bg-[#252528] px-2.5 py-1 text-[#404040] dark:text-[#d4d4d4] cursor-pointer transition-colors"
                  >
                    <Globe className="h-3.5 w-3.5" strokeWidth={1.75} />
                    <span>{activeLanguageLabel}</span>
                    <ChevronDown className="h-3 w-3 opacity-70" strokeWidth={1.75} />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  side="top"
                  align="start"
                  className="w-44 p-1.5 rounded-xl bg-white dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] shadow-none outline-none focus:outline-none"
                >
                  {supportedLanguages.map((item) => (
                    <DropdownMenuItem
                      key={item.code}
                      onClick={() => setLanguage(item.code)}
                      className="rounded-lg px-2.5 py-1.5 text-[12px] text-[#404040] dark:text-[#d4d4d4] focus:bg-[#f4f4f6] dark:focus:bg-[#383838] focus:text-[#161616] dark:focus:text-white cursor-pointer justify-between"
                    >
                      <span>{item.name}</span>
                      {language === item.code && (
                        <Check className="h-3.5 w-3.5 text-[#161616] dark:text-white" strokeWidth={2} />
                      )}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>

              <button
                type="button"
                onClick={onToggleTheme}
                className="flex items-center gap-1.5 rounded-lg border border-[#e2e2e4] dark:border-[#383838] bg-[#ffffff] dark:bg-[#1b1b1b] hover:bg-[#f4f4f6] dark:hover:bg-[#252528] px-2.5 py-1 text-[#404040] dark:text-[#d4d4d4] cursor-pointer transition-colors"
                title={t.login.switchAppearance}
                aria-label={t.login.switchAppearance}
              >
                {resolvedTheme === "dark" ? (
                  <Sun className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Moon className="h-3.5 w-3.5" strokeWidth={1.75} />
                )}
                <span>{resolvedTheme === "dark" ? t.login.light : t.login.dark}</span>
              </button>
            </div>
            <span>{t.login.platformTag}</span>
          </div>
        </div>

        {/* Right Column: Impasto Bridge Artwork (Desktop only) */}
        <div className="hidden lg:flex lg:w-1/2 h-full p-4 overflow-hidden items-center justify-center">
          <div className="relative h-full w-full max-h-full overflow-hidden rounded-3xl border border-[#e2e2e4] dark:border-[#383838]">
            <img
              src={authArt}
              alt={t.login.artAlt}
              className="h-full w-full object-cover select-none"
              draggable={false}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
