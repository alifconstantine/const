import {
  Music2,
  Pause,
  Play,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
} from "lucide-react";
import type { MediaState } from "../../../../electron/constdive/types";
import { useTranslation } from "../../../lib/i18n";

function formatDuration(secs: number): string {
  const s = Math.max(0, Math.floor(secs));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, "0")}`;
}

export function NowPlayingTab({
  media,
  dark,
}: {
  media: MediaState;
  dark: boolean;
}) {
  const { t } = useTranslation();
  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const btnBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-white"
    : "bg-[#f1f1f3] hover:bg-[#e5e5e8] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  if (!media.active) {
    return (
      <div
        className={`h-full rounded-2xl ${cardBg} p-5 flex items-center justify-center gap-4`}
      >
        <div
          className={`size-14 rounded-2xl flex items-center justify-center shrink-0 ${
            dark ? "bg-[#2b2b2b]" : "bg-[#e9e9ec]"
          }`}
        >
          <Music2 className={`size-6 ${textMuted}`} />
        </div>
        <div className="min-w-0 max-w-xs">
          <p className={`text-sm font-medium ${textPrimary}`}>
            {t("constDive.noMediaTitle")}
          </p>
          <p className={`text-xs mt-1 leading-relaxed ${textMuted}`}>
            {t("constDive.noMediaDesc")}
          </p>
        </div>
      </div>
    );
  }

  const progress =
    media.durationSecs > 0.5
      ? Math.max(0, Math.min(1, media.positionSecs / media.durationSecs))
      : 0;

  const cmd = (
    action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
    value?: number,
  ) => {
    void window.electron?.constdive?.mediaCommand?.(action, value);
  };

  return (
    <div
      className={`h-full rounded-2xl ${cardBg} p-4 flex flex-col justify-between gap-3`}
    >
      <div className="flex items-center gap-4 min-w-0">
        {media.artworkDataUrl ? (
          <img
            src={media.artworkDataUrl}
            alt=""
            className="size-20 rounded-xl object-cover shrink-0"
          />
        ) : (
          <div
            className={`size-20 rounded-xl flex items-center justify-center shrink-0 ${
              dark ? "bg-[#2b2b2b]" : "bg-[#e9e9ec]"
            }`}
          >
            <Music2 className={`size-7 ${textMuted}`} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {media.sourceApp && (
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                  dark ? "bg-[#2b2b2b] text-[#d4d4d4]" : "bg-[#e9e9ec] text-[#525252]"
                }`}
              >
                {media.sourceApp}
              </span>
            )}
          </div>
          <h3 className={`text-base font-medium truncate mt-1.5 ${textPrimary}`}>
            {media.title || media.sourceApp}
          </h3>
          <p className={`text-xs truncate mt-0.5 ${textMuted}`}>
            {[media.artist, media.album].filter(Boolean).join(" — ") || "—"}
          </p>
        </div>
      </div>

      {/* Scrubber */}
      <div className="space-y-1.5">
        <div
          onClick={(e) => {
            if (!media.canSeek) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const frac = (e.clientX - rect.left) / Math.max(1, rect.width);
            cmd("seek_fraction", Math.max(0, Math.min(1, frac)));
          }}
          className={`h-2 rounded-full overflow-hidden ${
            dark ? "bg-[#2b2b2b]" : "bg-[#e5e5e8]"
          } ${media.canSeek ? "cursor-pointer" : "cursor-default"}`}
        >
          <div
            className="h-full bg-[#0066ff] rounded-full transition-[width] duration-200"
            style={{ width: `${progress * 100}%` }}
          />
        </div>
        <div className={`flex items-center justify-between text-[11px] tabular-nums ${textMuted}`}>
          <span>{formatDuration(media.positionSecs)}</span>
          <span>{media.durationSecs > 0.5 ? formatDuration(media.durationSecs) : "--:--"}</span>
        </div>
      </div>

      {/* Transport Controls */}
      <div className="flex items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={() => cmd("seek_delta", -10)}
          disabled={!media.canSeek}
          className={`size-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
          title="-10s"
        >
          <RotateCcw className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => cmd("prev")}
          disabled={!media.canPrev}
          className={`size-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
        >
          <SkipBack className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => cmd("toggle")}
          className="size-10 rounded-full flex items-center justify-center bg-[#0066ff] text-white hover:opacity-90 transition-opacity cursor-pointer outline-none"
        >
          {media.playing ? (
            <Pause className="size-4 fill-current" />
          ) : (
            <Play className="size-4 fill-current ml-0.5" />
          )}
        </button>
        <button
          type="button"
          onClick={() => cmd("next")}
          disabled={!media.canNext}
          className={`size-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
        >
          <SkipForward className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => cmd("seek_delta", 10)}
          disabled={!media.canSeek}
          className={`size-9 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
          title="+10s"
        >
          <RotateCw className="size-4" />
        </button>
      </div>
    </div>
  );
}
