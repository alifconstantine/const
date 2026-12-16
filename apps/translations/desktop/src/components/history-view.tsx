import { useCallback, useEffect, useState } from "react";
import { ScrollArea } from "@const/ui";
import { toast } from "sonner";
import { ArrowUpRight, Clock, Copy, Search, Trash2 } from "lucide-react";
import { useI18n } from "../lib/i18n";
import { getLanguageLabel } from "../lib/languages";
import {
  clearTranslationHistory,
  deleteTranslationHistory,
  listTranslationHistory,
} from "../lib/desktop-client";
import type { TranslationHistoryEntry } from "../vite-env";
import { ProviderIcon } from "./provider-icon";

interface HistoryViewProps {
  onOpenEntry: (entry: TranslationHistoryEntry) => void;
}

export function HistoryView({ onOpenEntry }: HistoryViewProps) {
  const { t } = useI18n();
  const [query, setQuery] = useState("");
  const [entries, setEntries] = useState<TranslationHistoryEntry[]>([]);
  const [loaded, setLoaded] = useState(false);

  const loadEntries = useCallback(async (search: string) => {
    const items = await listTranslationHistory(search);
    setEntries(items);
    setLoaded(true);
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadEntries(query);
    }, 120);
    return () => clearTimeout(timer);
  }, [query, loadEntries]);

  async function handleCopy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t.textView.copied);
    } catch {
      toast.error("Unable to copy.");
    }
  }

  async function handleDelete(id: string) {
    const ok = await deleteTranslationHistory(id);
    if (ok) {
      setEntries((prev) => prev.filter((item) => item.id !== id));
    }
  }

  async function handleClearAll() {
    await clearTranslationHistory();
    setEntries([]);
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col px-4 pb-4 gap-3 overflow-hidden">
      {/* Search + Clear Toolbar */}
      <div className="flex items-center justify-between gap-3 shrink-0">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[#737373] dark:text-[#969696]"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t.historyView.searchPlaceholder}
            className="w-full h-8 pl-9 pr-3 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12.5px] text-[#161616] dark:text-white placeholder-[#a3a3a3] dark:placeholder-[#5d5d5d] focus:outline-none focus:border-[#737373]"
          />
        </div>

        {entries.length > 0 && (
          <button
            type="button"
            onClick={() => void handleClearAll()}
            className="h-8 px-3 rounded-xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] text-[12px] font-medium text-[#dc2626] dark:text-[#f87171] hover:bg-[#fef2f2] dark:hover:bg-[#2a1a1a] cursor-pointer transition-colors"
          >
            {t.historyView.clearAll}
          </button>
        )}
      </div>

      {/* Results List */}
      <ScrollArea className="flex-1 min-h-0 pr-2">
        {!loaded ? null : entries.length === 0 ? (
          <div className="min-h-[360px] flex flex-col items-center justify-center text-center max-w-md mx-auto py-12">
            <div
              aria-hidden="true"
              className="w-12 h-12 rounded-2xl bg-[#f4f4f6] dark:bg-[#2b2b2b] border border-[#dedee2] dark:border-[#383838] flex items-center justify-center text-[#404040] dark:text-[#d4d4d4]"
            >
              <Clock className="w-5 h-5" strokeWidth={1.6} />
            </div>
            <h2 className="mt-5 text-[18px] font-medium tracking-tight text-[#161616] dark:text-white">
              {query.trim() ? t.historyView.noSearchMatches : t.historyView.emptyHeading}
            </h2>
            <p className="mt-2 text-[13.5px] leading-relaxed text-[#737373] dark:text-[#969696]">
              {t.historyView.emptyDescription}
            </p>
          </div>
        ) : (
          <div className="space-y-2.5 pb-2">
            {entries.map((entry) => (
              <div
                key={entry.id}
                className="rounded-2xl bg-[#ffffff] dark:bg-[#222222] border border-[#e2e2e4] dark:border-[#383838] p-4 space-y-2.5"
              >
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[11.5px] font-medium text-[#737373] dark:text-[#969696] min-w-0">
                    <ProviderIcon providerId={entry.providerId} size={14} />
                    <span className="truncate text-[#404040] dark:text-[#d4d4d4]">
                      {getLanguageLabel(entry.sourceLang)} → {getLanguageLabel(entry.targetLang)}
                    </span>
                    <span className="truncate opacity-70">{entry.model}</span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] text-[#737373] dark:text-[#969696] tabular-nums mr-1">
                      {new Date(entry.createdAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenEntry(entry)}
                      title={t.historyView.openInTranslator}
                      aria-label={t.historyView.openInTranslator}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] cursor-pointer"
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCopy(entry.translatedText)}
                      title={t.historyView.copyTranslation}
                      aria-label={t.historyView.copyTranslation}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#737373] dark:text-[#969696] hover:text-[#161616] dark:hover:text-white hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(entry.id)}
                      title={t.historyView.deleteEntry}
                      aria-label={t.historyView.deleteEntry}
                      className="w-7 h-7 rounded-lg flex items-center justify-center text-[#737373] dark:text-[#969696] hover:text-[#dc2626] dark:hover:text-[#f87171] hover:bg-[#f4f4f6] dark:hover:bg-[#2b2b2b] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" strokeWidth={1.75} />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 select-text">
                  <p className="text-[13px] leading-relaxed text-[#737373] dark:text-[#969696] line-clamp-3">
                    {entry.sourceText}
                  </p>
                  <p className="text-[13.5px] leading-relaxed text-[#161616] dark:text-white line-clamp-3">
                    {entry.translatedText}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
