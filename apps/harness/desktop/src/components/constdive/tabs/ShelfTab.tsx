import { ScrollArea } from "@const/ui";
import {
  Copy,
  ExternalLink,
  File as FileIcon,
  Folder,
  FolderOpen,
  Trash2,
  Upload,
} from "lucide-react";
import type { ShelfItem } from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ShelfTab({
  items,
  dark,
}: {
  items: ShelfItem[];
  dark: boolean;
}) {
  const { t } = useTranslation();

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";
  const btnBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8] text-[#161616]";

  return (
    <div className={`h-full rounded-2xl ${cardBg} p-2.5 flex flex-col gap-2`}>
      <div className="flex items-center justify-between gap-2 shrink-0">
        <span className={`text-xs ${textMuted}`}>
          {t("constDive.shelfDropHint")}
        </span>
        {items.length > 0 && (
          <button
            type="button"
            onClick={() => void window.electron?.constdive?.clearShelf?.()}
            className={`h-7 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer outline-none shrink-0 ${btnBg}`}
          >
            <Trash2 className="size-3" />
            <span>{t("common.clear")}</span>
          </button>
        )}
      </div>

      <ScrollArea
        className="flex-1 min-h-0 w-full"
        thumbClassName={
          dark
            ? "bg-white/20 hover:bg-white/30"
            : "bg-black/15 hover:bg-black/25"
        }
      >
        {items.length === 0 ? (
          <div
            className={`h-28 rounded-xl border border-dashed flex flex-col items-center justify-center gap-1.5 text-center px-4 ${
              dark ? "border-[#383838] text-[#969696]" : "border-[#dedee2] text-[#737373]"
            }`}
          >
            <Upload className="size-5 text-[#0066ff]" />
            <p className={`text-xs font-medium ${textPrimary}`}>
              {t("constDive.shelfDropTitle")}
            </p>
            <p className="text-[11px]">{t("constDive.shelfDropHint")}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 pr-2">
            {items.map((item) => (
              <div
                key={item.id}
                className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl transition-colors ${
                  dark ? "bg-[#2b2b2b]/65 hover:bg-[#2b2b2b]" : "bg-white hover:bg-[#f1f1f3]"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {item.isDirectory ? (
                    <Folder className="size-4 text-[#0066ff] shrink-0" />
                  ) : (
                    <FileIcon className={`size-4 shrink-0 ${textMuted}`} />
                  )}
                  <div className="min-w-0">
                    <p className={`text-xs font-medium truncate ${textPrimary}`}>
                      {item.name}
                    </p>
                    <p className={`text-[11px] truncate ${textMuted}`}>
                      {[formatBytes(item.sizeBytes), item.path]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.openShelfItem?.(item.path)
                    }
                    title={t("common.open")}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer outline-none ${textMuted} hover:text-[#0066ff]`}
                  >
                    <ExternalLink className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.revealShelfItem?.(item.path)
                    }
                    title={t("constDive.reveal")}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer outline-none ${textMuted} hover:text-[#0066ff]`}
                  >
                    <FolderOpen className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.copyClipboard?.(item.path)
                    }
                    title={t("common.copy")}
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer outline-none ${textMuted} hover:text-[#0066ff]`}
                  >
                    <Copy className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void window.electron?.constdive?.removeShelfItem?.(item.id)
                    }
                    className={`p-1.5 rounded-lg transition-colors cursor-pointer outline-none ${textMuted} hover:text-[#ef4444]`}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
