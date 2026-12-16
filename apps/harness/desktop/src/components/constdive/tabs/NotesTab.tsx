import { useState } from "react";
import { ScrollArea } from "@const/ui";
import { Check, ClipboardPaste, Plus, Trash2 } from "lucide-react";
import type { NotchNote } from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

export function NotesTab({
  notes,
  dark,
}: {
  notes: NotchNote[];
  dark: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const inputBg = dark
    ? "bg-[#2b2b2b] text-white placeholder:text-[#5d5d5d]"
    : "bg-white text-[#161616] placeholder:text-[#969696]";
  const btnBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-[#d4d4d4]"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  const submitDraft = async () => {
    const clean = draft.trim();
    if (!clean) return;
    setDraft("");
    await window.electron?.constdive?.addNote?.(clean);
  };

  const pasteClipboard = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        await window.electron?.constdive?.addNote?.(text.trim());
      }
    } catch {
      // Ignore denied clipboard read
    }
  };

  return (
    <div className={`h-full rounded-2xl ${cardBg} p-3 flex flex-col gap-2.5`}>
      <div className="flex items-center gap-2 shrink-0">
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void submitDraft();
            }
          }}
          placeholder={t("constDive.notesPlaceholder")}
          className={`flex-1 min-w-0 h-8 rounded-xl px-3 text-xs outline-none focus:outline-none ${inputBg}`}
        />
        <button
          type="button"
          onClick={() => void pasteClipboard()}
          className={`h-8 px-2.5 rounded-xl text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer outline-none ${btnBg}`}
        >
          <ClipboardPaste className="size-3.5" />
          <span>{t("constDive.notesPaste")}</span>
        </button>
        <button
          type="button"
          onClick={() => void submitDraft()}
          disabled={!draft.trim()}
          className="size-8 rounded-xl bg-[#0066ff] text-white inline-flex items-center justify-center hover:opacity-90 disabled:opacity-40 cursor-pointer outline-none shrink-0"
        >
          <Plus className="size-4" />
        </button>
      </div>

      <ScrollArea
        className="flex-1 min-h-0 w-full"
        thumbClassName={
          dark
            ? "bg-white/20 hover:bg-white/30"
            : "bg-black/15 hover:bg-black/25"
        }
      >
        {notes.length === 0 ? (
          <div className={`py-10 text-center text-xs ${textMuted}`}>
            {t("constDive.notesEmpty")}
          </div>
        ) : (
          <div className="flex flex-col gap-1.5 pr-2">
            {notes.map((note) => (
              <div
                key={note.id}
                className={`group flex items-center justify-between gap-2 px-3 py-2 rounded-xl transition-colors ${
                  dark ? "bg-[#2b2b2b]/65 hover:bg-[#2b2b2b]" : "bg-white hover:bg-[#f1f1f3]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => void window.electron?.constdive?.toggleNote?.(note.id)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer outline-none"
                >
                  <span
                    className={`size-4 rounded-md flex items-center justify-center shrink-0 transition-colors ${
                      note.done
                        ? "bg-[#0066ff] text-white"
                        : dark
                          ? "bg-[#161616] border border-[#383838]"
                          : "bg-[#f1f1f3] border border-[#dedee2]"
                    }`}
                  >
                    {note.done && <Check className="size-3" />}
                  </span>
                  <span
                    className={`text-xs truncate ${
                      note.done ? `${textMuted} line-through` : textPrimary
                    }`}
                  >
                    {note.text}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void window.electron?.constdive?.deleteNote?.(note.id)}
                  className={`p-1 rounded-lg opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer outline-none ${textMuted} hover:text-[#ef4444]`}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </ScrollArea>
    </div>
  );
}
