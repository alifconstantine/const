import { useEffect, useState } from "react";
import { cn } from "@const/ui";
import { Toaster } from "sonner";
import { Loader2 } from "lucide-react";
import {
  getDesktopSession,
  getProvidersState,
  signOutDesktop,
  subscribeAuthState,
  switchDesktopAccount,
} from "./lib/desktop-client";
import { useInterfaceZoom, useTheme } from "./lib/theme";
import { LoginView } from "./components/login-view";
import { MainWorkspace } from "./components/main-workspace";
import { Sidebar, type StudioView } from "./components/sidebar";
import type { ProvidersStateSnapshot, SessionSnapshot } from "./vite-env";

export default function App() {
  const { theme, resolvedTheme, setTheme, toggleTheme } = useTheme();
  const { zoom, zoomOptions, setZoom } = useInterfaceZoom();
  const [session, setSession] = useState<SessionSnapshot | null>(null);
  const [providersState, setProvidersState] =
    useState<ProvidersStateSnapshot | null>(null);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [activeView, setActiveView] = useState<StudioView>("text");

  useEffect(() => {
    let mounted = true;
    void getDesktopSession().then((snapshot) => {
      if (mounted) setSession(snapshot);
    });
    const unsubscribe = subscribeAuthState((snapshot) => {
      if (mounted) setSession(snapshot);
    });
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  // Load/refresh providers state whenever authentication changes
  useEffect(() => {
    if (!session || session.status !== "authenticated") return;
    let mounted = true;
    void getProvidersState().then((state) => {
      if (mounted && state) setProvidersState(state);
    });
    return () => {
      mounted = false;
    };
  }, [session?.status, session?.user?.tokenHint]);

  if (!session) {
    return (
      <div className="h-full w-full flex items-center justify-center bg-[#f8f8f8] dark:bg-[#161616] text-[#737373] dark:text-[#969696]">
        <Loader2 className="w-5 h-5 animate-spin" strokeWidth={1.75} />
      </div>
    );
  }

  if (session.status === "unauthenticated") {
    return (
      <LoginView
        resolvedTheme={resolvedTheme}
        onToggleTheme={toggleTheme}
        onSessionUpdated={setSession}
      />
    );
  }

  return (
    <div
      className={cn(
        "h-full w-full max-w-full flex bg-[#ececee] dark:bg-[#101011] text-[#262626] dark:text-[#d4d4d4] overflow-hidden select-none p-2.5",
        isSidebarOpen ? "gap-2.5" : "gap-0",
      )}
    >
      {/* Collapsible Left Studio Sidebar (268px, Const Harness geometry) */}
      <div
        className={cn(
          "shrink-0 overflow-hidden transition-[width,opacity] duration-200",
          isSidebarOpen ? "w-[268px] opacity-100" : "w-0 opacity-0 pointer-events-none",
        )}
      >
        <div className="w-[268px] h-full">
          <Sidebar
            activeView={activeView}
            onSelectView={setActiveView}
            onCollapse={() => setIsSidebarOpen(false)}
            theme={theme}
            onSelectTheme={setTheme}
            zoom={zoom}
            zoomOptions={zoomOptions}
            onSelectZoom={setZoom}
            session={session}
            onSignOut={() => void signOutDesktop().then(setSession)}
            onSwitchAccount={() => void switchDesktopAccount()}
          />
        </div>
      </div>

      {/* Main Content Canvas */}
      <MainWorkspace
        activeView={activeView}
        onSelectView={setActiveView}
        isSidebarOpen={isSidebarOpen}
        onExpandSidebar={() => setIsSidebarOpen(true)}
        session={session}
        providersState={providersState}
        onProvidersStateChanged={setProvidersState}
      />

      <Toaster
        position="bottom-right"
        toastOptions={{
          className:
            "shadow-none rounded-xl border border-[#e2e2e4] dark:border-[#383838] bg-[#ffffff] dark:bg-[#222222] text-[#161616] dark:text-white text-[12.5px] font-sans",
        }}
      />
    </div>
  );
}
