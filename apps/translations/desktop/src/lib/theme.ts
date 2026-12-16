import { useCallback, useEffect, useState } from "react";

export type AppTheme = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

export const ZOOM_OPTIONS = [80, 90, 100, 110, 125] as const;
export type InterfaceZoom = (typeof ZOOM_OPTIONS)[number];

const THEME_PREF_KEY = "const_translations_theme";
const ZOOM_PREF_KEY = "const_translations_zoom";

function readInitialTheme(): AppTheme {
  if (typeof window === "undefined") return "dark";
  try {
    const saved = window.localStorage.getItem(THEME_PREF_KEY);
    if (saved === "system" || saved === "light" || saved === "dark") {
      return saved;
    }
  } catch {
    // Ignore storage access errors in restricted environments.
  }
  return "dark";
}

function readInitialZoom(): InterfaceZoom {
  if (typeof window === "undefined") return 100;
  try {
    const saved = Number(window.localStorage.getItem(ZOOM_PREF_KEY));
    if (ZOOM_OPTIONS.includes(saved as InterfaceZoom)) {
      return saved as InterfaceZoom;
    }
  } catch {
    // Ignore storage access errors.
  }
  return 100;
}

export function resolveEffectiveTheme(theme: AppTheme): ResolvedTheme {
  if (theme !== "system") return theme;
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  return "dark";
}

export function applyDocumentTheme(theme: AppTheme): ResolvedTheme {
  const effective = resolveEffectiveTheme(theme);
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (effective === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
  }
  if (typeof window !== "undefined" && window.translationsDesktop?.setThemeMode) {
    void window.translationsDesktop.setThemeMode(theme);
  }
  return effective;
}

export function applyInterfaceZoom(zoom: InterfaceZoom): void {
  if (typeof window === "undefined") return;
  const factor = zoom / 100;
  if (window.translationsDesktop?.setZoomFactor) {
    window.translationsDesktop.setZoomFactor(factor);
  }
}

export function useTheme() {
  const [theme, setTheme] = useState<AppTheme>(readInitialTheme);
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    resolveEffectiveTheme(readInitialTheme()),
  );

  useEffect(() => {
    setResolvedTheme(applyDocumentTheme(theme));
    try {
      window.localStorage.setItem(THEME_PREF_KEY, theme);
    } catch {
      // Ignore storage access errors.
    }

    if (theme !== "system" || typeof window === "undefined" || !window.matchMedia) {
      return;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => {
      setResolvedTheme(applyDocumentTheme("system"));
    };
    mediaQuery.addEventListener("change", onChange);
    return () => mediaQuery.removeEventListener("change", onChange);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (resolveEffectiveTheme(prev) === "dark" ? "light" : "dark"));
  }, []);

  return { theme, resolvedTheme, setTheme, toggleTheme };
}

export function useInterfaceZoom() {
  const [zoom, setZoomState] = useState<InterfaceZoom>(readInitialZoom);

  const setZoom = useCallback((next: InterfaceZoom) => {
    setZoomState(next);
    applyInterfaceZoom(next);
    try {
      window.localStorage.setItem(ZOOM_PREF_KEY, String(next));
    } catch {
      // Ignore storage access errors.
    }
  }, []);

  useEffect(() => {
    applyInterfaceZoom(zoom);
    const timer = setTimeout(() => applyInterfaceZoom(zoom), 50);
    return () => clearTimeout(timer);
  }, [zoom]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      if (event.key === "=" || event.key === "+") {
        event.preventDefault();
        setZoomState((prev) => {
          const idx = ZOOM_OPTIONS.indexOf(prev);
          const next = ZOOM_OPTIONS[Math.min(ZOOM_OPTIONS.length - 1, idx + 1)] ?? prev;
          applyInterfaceZoom(next);
          try {
            window.localStorage.setItem(ZOOM_PREF_KEY, String(next));
          } catch {
            // Ignore
          }
          return next;
        });
      } else if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        setZoomState((prev) => {
          const idx = ZOOM_OPTIONS.indexOf(prev);
          const next = ZOOM_OPTIONS[Math.max(0, idx - 1)] ?? prev;
          applyInterfaceZoom(next);
          try {
            window.localStorage.setItem(ZOOM_PREF_KEY, String(next));
          } catch {
            // Ignore
          }
          return next;
        });
      } else if (event.key === "0") {
        event.preventDefault();
        setZoom(100);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [setZoom]);

  return { zoom, setZoom, zoomOptions: ZOOM_OPTIONS };
}
