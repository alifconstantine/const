import { useRef, useState } from "react";

export interface StudioSliderProps {
  value: number;
  muted?: boolean;
  disabled?: boolean;
  dark: boolean;
  size?: "md" | "sm";
  ariaLabel: string;
  onChange: (value: number, commit: boolean) => void;
}

export function StudioSlider({
  value,
  muted = false,
  disabled = false,
  dark,
  size = "md",
  ariaLabel,
  onChange,
}: StudioSliderProps) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const clamped = Number.isFinite(value)
    ? Math.max(0, Math.min(100, value))
    : 0;

  const computeFromClientX = (clientX: number): number => {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return clamped;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    return Math.max(0, Math.min(100, Math.round(raw)));
  };

  const trackHeightClass = size === "sm" ? "h-1" : "h-1.5";
  const hitHeightClass = size === "sm" ? "h-5" : "h-5";
  const thumbSizeClass = size === "sm" ? "size-3" : "size-3.5";

  return (
    <div
      ref={trackRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-disabled={disabled}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      onPointerDown={(e) => {
        if (disabled) return;
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
        onChange(computeFromClientX(e.clientX), false);
      }}
      onPointerMove={(e) => {
        if (!dragging || disabled) return;
        onChange(computeFromClientX(e.clientX), false);
      }}
      onPointerUp={(e) => {
        if (!dragging) return;
        setDragging(false);
        if (!disabled) {
          onChange(computeFromClientX(e.clientX), true);
        }
      }}
      onPointerCancel={() => {
        setDragging(false);
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "ArrowRight" || e.key === "ArrowUp") {
          e.preventDefault();
          onChange(Math.min(100, Math.round(clamped) + 5), true);
        } else if (e.key === "ArrowLeft" || e.key === "ArrowDown") {
          e.preventDefault();
          onChange(Math.max(0, Math.round(clamped) - 5), true);
        } else if (e.key === "Home") {
          e.preventDefault();
          onChange(0, true);
        } else if (e.key === "End") {
          e.preventDefault();
          onChange(100, true);
        }
      }}
      className={`group relative w-full ${hitHeightClass} flex items-center select-none outline-none ${
        disabled ? "opacity-40 cursor-default" : "cursor-pointer"
      }`}
    >
      <div
        className={`relative w-full ${trackHeightClass} rounded-full overflow-hidden ${
          dark ? "bg-[#383838]" : "bg-[#dcdce0]"
        }`}
      >
        <div
          className={`h-full rounded-full ${
            muted
              ? dark
                ? "bg-[#6b6b6b]"
                : "bg-[#9e9ea6]"
              : "bg-[#0066ff]"
          }`}
          style={{ width: `${clamped}%` }}
        />
      </div>

      <span
        aria-hidden="true"
        className={`pointer-events-none absolute top-1/2 -translate-y-1/2 -translate-x-1/2 ${thumbSizeClass} rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-transform duration-100 ${
          dragging ? "scale-110" : "group-hover:scale-110"
        }`}
        style={{ left: `${clamped}%` }}
      />
    </div>
  );
}
