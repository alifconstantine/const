import { useMemo, useState } from "react";
import { ScrollArea } from "@const/ui";
import { Check, Copy, Search, Trash2 } from "lucide-react";
import type { ClipboardEntry } from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

function formatAge(copiedAt: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - copiedAt) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  return `${Math.floor(diffMin / 60)}h`;
}

export function ClipboardTab({
  entries,
  dark,
}: {
  entries: ClipboardEntry[];
  dark: boolean;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.text.toLowerCase().includes(q));
  }, [entries, query]);

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const inputBg = dark
    ? "bg-[#2b2b2b] text-white placeholder:text-[#5d5d5d]"
    : "bg-white text-[#161616] placeholder:text-[#969696]";
  const btnBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const handleCopy = async (entry: ClipboardEntry) => {
    await window.electron?.constdive?.copyClipboard?.(entry.text);
    setCopiedId(entry.id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === entry.id ? null : cur));
    }, 1200);
  };

  return (
    <div className={`h-full rounded-2xl ${cardBg} p-3 flex flex-col gap-2.5`}>
      <div className="flex items-center gap-2 shrink-0">
        <div className="relative flex-1 min-w-0">
          <Search
            className={`size-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${textMuted}`}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("constDive.clipboardSearchPlaceholder")}
            className={`w-full h-8 rounded-xl pl-8 pr-3 text-xs outline-none focus:outline-none ${inputBg}`}
          />
        </div>
        {entries.length > 0 && (
          <button
            type="button"
            onClick={() => void window.electron?.constdive?.clearClipboard?.()}
            className={`h-8 px-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer outline-none ${btnBg}`}
          >
            <Trash2 className="size-3.5" />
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
        {filtered.length === 0 ? (
          <div className={`py-10 text-center text-xs ${textMuted}`}>
            {t("constDive.clipboardEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 pr-2">
            {filtered.map((entry) => {
              const isCopied = copiedId === entry.id;
              return (
                <div
                  key={entry.id}
                  className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl transition-colors ${
                    dark ? "bg-[#2b2b2b]/65 hover:bg-[#2b2b2b]" : "bg-white hover:bg-[#f1f1f3]"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleCopy(entry)}
                    className="flex-1 min-w-0 text-left cursor-pointer outline-none"
                  >
                    <p className={`text-xs truncate ${textPrimary}`}>
                      {entry.text.replace(/\s+/g, " ").trim()}
                    </p>
                  </button>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className={`text-[11px] tabular-nums ${textMuted}`}>
                      {isCopied ? t("constDive.copiedChip") : formatAge(entry.copiedAt)}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(entry)}
                      className={`p-1 rounded-lg transition-colors cursor-pointer outline-none ${
                        isCopied ? "text-[#22c55e]" : `${textMuted} hover:text-[#0066ff]`
                      }`}
                    >
                      {isCopied ? (
                        <Check className="size-3.5" />
                      ) : (
                        <Copy className="size-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void window.electron?.constdive?.deleteClipboard?.(entry.id)
                      }
                      className={`p-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer outline-none ${textMuted} hover:text-[#ef4444]`}
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
