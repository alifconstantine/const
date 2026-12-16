import { useEffect, useRef, useState } from "react";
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
import { StudioSlider } from "../StudioSlider";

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
  const [displayPos, setDisplayPos] = useState(media.positionSecs);
  const draggingRef = useRef(false);
  const [dragPct, setDragPct] = useState<number | null>(null);

  useEffect(() => {
    if (!draggingRef.current) {
      setDisplayPos(media.positionSecs);
    }
  }, [media.positionSecs, media.title]);

  useEffect(() => {
    if (!media.active || !media.playing || media.durationSecs <= 0.5) return;
    const id = window.setInterval(() => {
      if (draggingRef.current) return;
      setDisplayPos((prev) => Math.min(media.durationSecs, prev + 0.25));
    }, 250);
    return () => window.clearInterval(id);
  }, [media.active, media.playing, media.durationSecs]);

  const cardBg = dark ? "bg-[#222222]" : "bg-[#f8f9fa]";
  const btnBg = dark
    ? "bg-[#2b2b2b] hover:bg-[#383838] text-white"
    : "bg-[#ececef] hover:bg-[#e1e1e6] text-[#161616]";
  const textPrimary = dark ? "text-white" : "text-[#161616]";
  const textMuted = dark ? "text-[#969696]" : "text-[#737373]";

  if (!media.active) {
    return (
      <div
        className={`h-full rounded-2xl ${cardBg} p-4 flex items-center justify-center gap-4`}
      >
        <div
          className={`size-12 rounded-2xl flex items-center justify-center shrink-0 ${
            dark ? "bg-[#2b2b2b]" : "bg-[#e9e9ec]"
          }`}
        >
          <Music2 className={`size-5 ${textMuted}`} />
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

  const hasDuration = media.durationSecs > 0.5;
  const computedPct = hasDuration
    ? Math.max(0, Math.min(100, (displayPos / media.durationSecs) * 100))
    : 0;
  const sliderPct = dragPct ?? computedPct;
  const shownPos =
    dragPct !== null && hasDuration
      ? (dragPct / 100) * media.durationSecs
      : displayPos;

  const cmd = (
    action: "toggle" | "next" | "prev" | "seek_fraction" | "seek_delta",
    value?: number,
  ) => {
    void window.electron?.constdive?.mediaCommand?.(action, value);
  };

  return (
    <div
      className={`h-full rounded-2xl ${cardBg} p-3 flex flex-col justify-between gap-2`}
    >
      {/* Top Row: Album Thumbnail + Track Meta + Transport Controls */}
      <div className="flex items-center justify-between gap-3 min-w-0">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          {media.artworkDataUrl ? (
            <img
              src={media.artworkDataUrl}
              alt=""
              className="size-[72px] rounded-xl object-cover shrink-0 shadow-xs"
            />
          ) : (
            <div
              className={`size-[72px] rounded-xl flex items-center justify-center shrink-0 ${
                dark ? "bg-[#2b2b2b]" : "bg-[#e9e9ec]"
              }`}
            >
              <Music2 className={`size-6 ${textMuted}`} />
            </div>
          )}

          <div className="min-w-0 flex-1">
            {media.sourceApp && (
              <span
                className={`inline-block text-[10px] font-medium px-2 py-0.5 rounded-full ${
                  dark
                    ? "bg-[#2b2b2b] text-[#d4d4d4]"
                    : "bg-[#e9e9ec] text-[#525252]"
                }`}
              >
                {media.sourceApp}
              </span>
            )}
            <h3 className={`text-sm font-medium truncate mt-1 ${textPrimary}`}>
              {media.title || media.sourceApp}
            </h3>
            <p className={`text-xs truncate mt-0.5 ${textMuted}`}>
              {[media.artist, media.album].filter(Boolean).join(" — ") || "—"}
            </p>
          </div>
        </div>

        {/* Transport Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => cmd("seek_delta", -10)}
            disabled={!media.canSeek}
            className={`size-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
            title="-10s"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => cmd("prev")}
            disabled={!media.canPrev}
            className={`size-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
          >
            <SkipBack className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => cmd("toggle")}
            className="size-9 rounded-full flex items-center justify-center bg-[#0066ff] text-white hover:opacity-90 transition-opacity cursor-pointer outline-none"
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
            className={`size-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
          >
            <SkipForward className="size-3.5" />
          </button>
          <button
            type="button"
            onClick={() => cmd("seek_delta", 10)}
            disabled={!media.canSeek}
            className={`size-8 rounded-full flex items-center justify-center transition-colors disabled:opacity-35 cursor-pointer outline-none ${btnBg}`}
            title="+10s"
          >
            <RotateCw className="size-3.5" />
          </button>
        </div>
      </div>

      {/* Smooth Seek Slider + Timestamps */}
      <div className="space-y-0.5">
        <StudioSlider
          value={sliderPct}
          disabled={!media.canSeek || !hasDuration}
          dark={dark}
          ariaLabel={media.title || media.sourceApp || "Playback"}
          onChange={(pct, commit) => {
            if (!hasDuration || !media.canSeek) return;
            draggingRef.current = !commit;
            if (commit) {
              setDragPct(null);
              const nextSec = (pct / 100) * media.durationSecs;
              setDisplayPos(nextSec);
              cmd("seek_fraction", pct / 100);
            } else {
              setDragPct(pct);
            }
          }}
        />
        <div
          className={`flex items-center justify-between text-[11px] tabular-nums ${textMuted}`}
        >
          <span>{formatDuration(shownPos)}</span>
          <span>
            {hasDuration ? formatDuration(media.durationSecs) : "--:--"}
          </span>
        </div>
      </div>
    </div>
  );
}
