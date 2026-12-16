import { useEffect, useState, type CSSProperties } from "react";
import { Copy, Minus, Square, X } from "lucide-react";

const NO_DRAG_STYLE = { WebkitAppRegion: "no-drag" } as CSSProperties;

export function WindowControls() {
  const [isMaximized, setIsMaximized] = useState(false);

  useEffect(() => {
    const api = window.translationsDesktop;
    if (!api) return;
    void api.isMaximized().then((max) => setIsMaximized(Boolean(max)));
    return api.onMaximizedChange((max) => setIsMaximized(Boolean(max)));
  }, []);

  return (
    <div
      className="flex items-center gap-0.5 text-[#737373] dark:text-[#969696] shrink-0"
      style={NO_DRAG_STYLE}
    >
      <button
        type="button"
        onClick={() => void window.translationsDesktop?.minimizeWindow()}
        className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#161616] dark:hover:text-white transition-colors cursor-pointer"
        title="Minimize"
        aria-label="Minimize window"
      >
        <Minus className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>

      <button
        type="button"
        onClick={() => void window.translationsDesktop?.maximizeWindow()}
        className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-black/5 dark:hover:bg-white/10 hover:text-[#161616] dark:hover:text-white transition-colors cursor-pointer"
        title={isMaximized ? "Restore" : "Maximize"}
        aria-label={isMaximized ? "Restore window" : "Maximize window"}
      >
        {isMaximized ? (
          <Copy className="w-3 h-3 rotate-180" strokeWidth={1.75} />
        ) : (
          <Square className="w-3 h-3" strokeWidth={1.75} />
        )}
      </button>

      <button
        type="button"
        onClick={() => void window.translationsDesktop?.closeWindow()}
        className="w-7 h-7 flex items-center justify-center rounded-md hover:bg-[#e81123] hover:text-white transition-colors cursor-pointer"
        title="Close"
        aria-label="Close window"
      >
        <X className="w-3.5 h-3.5" strokeWidth={1.75} />
      </button>
    </div>
  );
}
