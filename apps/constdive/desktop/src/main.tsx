(globalThis as Record<symbol, unknown>)[Symbol.for("openui.devtools.autoMount")] = true;

import React, { Suspense, lazy } from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "@const/ui";
import { I18nProvider } from "./lib/i18n";
import "./index.css";

const params =
  typeof window !== "undefined"
    ? new URLSearchParams(window.location.search)
    : null;
const surfaceParam = params?.get("surface") || "settings";
const isNotchSurface = surfaceParam === "notch";
const isOverlaySurface = surfaceParam === "overlay";

if (isNotchSurface || isOverlaySurface) {
  document.documentElement.classList.add("constdive-surface");
}

const NotchApp = lazy(() => import("./components/constdive/NotchApp"));
const SettingsApp = lazy(() => import("./components/settings/SettingsApp"));
const OverlayApp = lazy(() => import("./components/skydive/OverlayApp"));

const rootElement = document.getElementById("root");
if (rootElement) {
  ReactDOM.createRoot(rootElement).render(
    <React.StrictMode>
      <I18nProvider>
        <Suspense fallback={null}>
          {isOverlaySurface ? (
            <OverlayApp />
          ) : isNotchSurface ? (
            <NotchApp />
          ) : (
            <>
              <SettingsApp initialTab={params?.get("tab") || "overview"} />
              <Toaster position="bottom-right" />
            </>
          )}
        </Suspense>
      </I18nProvider>
    </React.StrictMode>,
  );
}
