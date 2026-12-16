import { cn } from "@const/ui";

interface TranslationsLogoProps {
  className?: string;
  size?: number;
}

/**
 * Const Translations twin organic arcs emblem with a transparent surround.
 */
export function TranslationsLogo({
  className,
  size = 28,
}: TranslationsLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="112 112 288 288"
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
