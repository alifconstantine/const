import { useEffect, useRef, type ReactNode } from "react";
import { animate, useMotionValue } from "motion/react";
import type { NotchPosition, NotchShape } from "../../../electron/constdive/types";

export interface NotchShellProps {
  shape: NotchShape;
  position: NotchPosition;
  expanded: boolean;
  autoHidden: boolean;
  reduceMotion: boolean;
  dark: boolean;
  targetWidth: number;
  targetHeight: number;
  onTopEdgeEnter?: () => void;
  onShellPointerEnter?: () => void;
  onShellPointerLeave?: () => void;
  onInteractiveChange: (interactive: boolean) => void;
  onFilesDropped?: (paths: string[]) => void;
  children: ReactNode;
}

export function buildNotchSvgPath(
  width: number,
  height: number,
  bottomRadius: number,
  leftEar: number,
  rightEar: number,
): string {
  const w = Math.max(40, width);
  const h = Math.max(24, height);
  const r = Math.min(
    bottomRadius,
    w / 2 - 1,
    Math.max(4, h - Math.max(leftEar, rightEar) - 1),
  );
  const le = Math.max(0, leftEar);
  const re = Math.max(0, rightEar);

  return [
    `M 0,0`,
    le > 0 ? `Q ${le},0 ${le},${le}` : `L 0,0`,
    `L ${le},${h - r}`,
    `Q ${le},${h} ${le + r},${h}`,
    `L ${le + w - r},${h}`,
    `Q ${le + w},${h} ${le + w},${h - r}`,
    re > 0 ? `L ${le + w},${re}` : `L ${le + w},0`,
    re > 0 ? `Q ${le + w},0 ${le + w + re},0` : `L ${le + w},0`,
    `Z`,
  ].join(" ");
}

export function NotchShell({
  shape,
  position,
  expanded,
  autoHidden,
  reduceMotion,
  dark,
  targetWidth,
  targetHeight,
  onTopEdgeEnter,
  onShellPointerEnter,
  onShellPointerLeave,
  onInteractiveChange,
  onFilesDropped,
  children,
}: NotchShellProps) {
  const shellRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const pathRef = useRef<SVGPathElement>(null);
  const pillBgRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const lastInteractiveRef = useRef<boolean | null>(null);

  const leftEar =
    shape === "notch" && position !== "top_left" ? (expanded ? 20 : 14) : 0;
  const rightEar =
    shape === "notch" && position !== "top_right" ? (expanded ? 20 : 14) : 0;
  const bottomRadius =
    shape === "notch" ? (expanded ? 24 : 15) : expanded ? 24 : 17;

  const animWidth = useMotionValue(targetWidth);
  const animHeight = useMotionValue(targetHeight);
  const animLeftEar = useMotionValue(leftEar);
  const animRightEar = useMotionValue(rightEar);
  const animRadius = useMotionValue(bottomRadius);

  const updateDomGeometry = (
    w: number,
    h: number,
    le: number,
    re: number,
    r: number,
  ) => {
    const el = shellRef.current;
    const content = contentRef.current;
    if (!el) return;

    if (shape === "notch") {
      const totalW = w + le + re;
      el.style.width = `${totalW}px`;
      el.style.height = `${h}px`;
      if (svgRef.current) {
        svgRef.current.setAttribute("viewBox", `0 0 ${totalW} ${h}`);
        svgRef.current.setAttribute("width", String(totalW));
        svgRef.current.setAttribute("height", String(h));
      }
      if (pathRef.current) {
        pathRef.current.setAttribute(
          "d",
          buildNotchSvgPath(w, h, r, le, re),
        );
      }
      if (content) {
        const clampedR = Math.max(0, Math.min(r, h / 2, w / 2));
        content.style.paddingLeft = `${le}px`;
        content.style.paddingRight = `${re}px`;
        content.style.borderRadius = `0px 0px ${clampedR}px ${clampedR}px`;
      }
    } else {
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      const clampedR = Math.max(0, Math.min(r, h / 2, w / 2));
      if (pillBgRef.current) {
        pillBgRef.current.style.borderRadius = `${clampedR}px`;
      }
      if (content) {
        content.style.paddingLeft = "0px";
        content.style.paddingRight = "0px";
        content.style.borderRadius = `${clampedR}px`;
      }
    }
  };

  useEffect(() => {
    const sync = () => {
      updateDomGeometry(
        animWidth.get(),
        animHeight.get(),
        animLeftEar.get(),
        animRightEar.get(),
        animRadius.get(),
      );
    };
    sync();
    if (reduceMotion) {
      animWidth.set(targetWidth);
      animHeight.set(targetHeight);
      animLeftEar.set(leftEar);
      animRightEar.set(rightEar);
      animRadius.set(bottomRadius);
      updateDomGeometry(
        targetWidth,
        targetHeight,
        leftEar,
        rightEar,
        bottomRadius,
      );
      return;
    }
    const springOpts = {
      type: "spring" as const,
      stiffness: 420,
      damping: 34,
      mass: 0.85,
      onUpdate: sync,
    };
    const ctrlW = animate(animWidth, targetWidth, springOpts);
    const ctrlH = animate(animHeight, targetHeight, springOpts);
    const ctrlLE = animate(animLeftEar, leftEar, springOpts);
    const ctrlRE = animate(animRightEar, rightEar, springOpts);
    const ctrlR = animate(animRadius, bottomRadius, springOpts);
    return () => {
      ctrlW.stop();
      ctrlH.stop();
      ctrlLE.stop();
      ctrlRE.stop();
      ctrlR.stop();
    };
  }, [
    targetWidth,
    targetHeight,
    leftEar,
    rightEar,
    bottomRadius,
    shape,
    position,
    expanded,
    reduceMotion,
  ]);

  // Pointer & mouse hit-testing across the transparent window to keep outside areas 100% click-through.
  useEffect(() => {
    const emitInteractive = (val: boolean) => {
      if (lastInteractiveRef.current === val) return;
      lastInteractiveRef.current = val;
      onInteractiveChange(val);
    };

    const handleMove = (e: MouseEvent | PointerEvent) => {
      if (autoHidden && e.clientY <= 6) {
        onTopEdgeEnter?.();
      }
      const el = shellRef.current;
      if (!el) {
        emitInteractive(false);
        return;
      }
      const rect = el.getBoundingClientRect();
      const pad = 8;
      const inside =
        e.clientX >= rect.left - pad &&
        e.clientX <= rect.right + pad &&
        e.clientY >= Math.max(0, rect.top - pad) &&
        e.clientY <= rect.bottom + pad;
      emitInteractive(inside);
    };

    const handleLeave = () => {
      emitInteractive(false);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("mousemove", handleMove);
    document.addEventListener("mouseleave", handleLeave);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("mousemove", handleMove);
      document.removeEventListener("mouseleave", handleLeave);
    };
  }, [autoHidden, onInteractiveChange, onTopEdgeEnter]);

  const anchorJustify =
    position === "top_left"
      ? "justify-start"
      : position === "top_right"
        ? "justify-end"
        : "justify-center";

  const surfaceFill = dark ? "#161616" : "#ffffff";
  const pillBorder = dark ? "#383838" : "#dedee2";
  const notchDropShadow =
    expanded && !dark ? "drop-shadow(0 6px 16px rgba(0, 0, 0, 0.10))" : "none";
  const pillShadow = expanded
    ? dark
      ? "0 10px 24px rgba(0, 0, 0, 0.36)"
      : "0 8px 20px rgba(0, 0, 0, 0.12)"
    : dark
      ? "0 4px 12px rgba(0, 0, 0, 0.24)"
      : "0 4px 12px rgba(0, 0, 0, 0.10)";

  return (
    <div
      className={`w-screen h-screen flex items-start ${anchorJustify} select-none overflow-hidden font-sans`}
      style={{ background: "transparent" }}
      onDragOver={(e) => {
        e.preventDefault();
        lastInteractiveRef.current = true;
        onInteractiveChange(true);
      }}
      onDrop={(e) => {
        e.preventDefault();
        const files = Array.from(e.dataTransfer?.files || []);
        const paths = files
          .map((f) => window.electron?.getPathForFile?.(f) || (f as any).path || "")
          .filter(Boolean);
        if (paths.length > 0) {
          onFilesDropped?.(paths);
        }
      }}
    >
      <div
        ref={shellRef}
        onPointerEnter={onShellPointerEnter}
        onPointerLeave={onShellPointerLeave}
        className="relative transition-transform duration-200 ease-out"
        style={{
          marginTop: shape === "pill" ? 10 : 0,
          marginLeft: shape === "pill" && position === "top_left" ? 12 : 0,
          marginRight: shape === "pill" && position === "top_right" ? 12 : 0,
          transform: autoHidden
            ? `translateY(${shape === "pill" ? -46 : -30}px)`
            : "translateY(0px)",
          filter: shape === "notch" ? notchDropShadow : "none",
          willChange: "width, height",
        }}
      >
        {shape === "notch" ? (
          <svg
            ref={svgRef}
            className="absolute inset-0 pointer-events-none block"
            style={{ overflow: "visible" }}
          >
            <path ref={pathRef} fill={surfaceFill} stroke="none" />
          </svg>
        ) : (
          <div
            ref={pillBgRef}
            className="absolute inset-0 pointer-events-none"
            style={{
              backgroundColor: surfaceFill,
              border: `1px solid ${pillBorder}`,
              boxShadow: pillShadow,
            }}
          />
        )}

        <div ref={contentRef} className="relative z-10 w-full h-full overflow-hidden">
          {children}
        </div>
      </div>
    </div>
  );
}
