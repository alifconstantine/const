import { cn } from "@const/ui";

interface TranslationsLogoProps {
  className?: string;
  size?: number;
  variant?: "glyph" | "tile";
}

/**
 * Const Translations twin organic arcs emblem matching the Const Platform logo family.
 */
export function TranslationsLogo({
  className,
  size = 24,
  variant = "glyph",
}: TranslationsLogoProps) {
  if (variant === "tile") {
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        aria-hidden="true"
        className={cn("shrink-0 select-none rounded-lg", className)}
      >
        <rect
          width="512"
          height="512"
          rx="112"
          className="fill-[#161616] dark:fill-[#161616]"
        />
        <g
          fill="none"
          stroke="#ffffff"
          strokeWidth="62"
          strokeLinecap="round"
        >
          <path d="M 200 152 C 146 210 154 282 236 308" />
          <path d="M 276 204 C 358 230 366 302 312 360" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      aria-hidden="true"
      className={cn("shrink-0 select-none text-[#161616] dark:text-white", className)}
    >
      <g
        fill="none"
        stroke="currentColor"
        strokeWidth="62"
        strokeLinecap="round"
      >
        <path d="M 200 152 C 146 210 154 282 236 308" />
        <path d="M 276 204 C 358 230 366 302 312 360" />
      </g>
    </svg>
  );
}
