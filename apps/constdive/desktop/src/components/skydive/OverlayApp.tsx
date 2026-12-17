import { useEffect, useState } from "react";
import type { SkydiveSessionState } from "../../../electron/skydive/types";

const INITIAL_STATE: SkydiveSessionState = {
  active: false,
  paused: false,
  working: false,
  listening: false,
  continuousVoice: true,
  mode: "guide",
  statusText: "",
  liveActionLabel: "",
  lastCommand: "",
  answerText: "",
  steps: [],
  turns: [],
  targetApp: null,
  pinnedTargetHwnd: null,
  missingConfig: null,
  ttsAudioUrl: null,
  completionNotice: null,
  displayOrigin: [0, 0],
  scaleFactor: 1,
  showNumbers: false,
  uiaElements: [],
  annotations: [],
  pendingApproval: null,
  engineConnected: false,
  theme: "dark",
  language: "en",
};

/**
 * Pure non-interactive, non-focusable fullscreen visual overlay canvas.
 * Interactive controls live cleanly inside the Top Notch (`DivePanel`).
 */
export default function OverlayApp() {
  const [state, setState] = useState<SkydiveSessionState>(INITIAL_STATE);
  const dark = state.theme !== "light";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  useEffect(() => {
    const api = window.electron?.skydive;
    if (!api) return;
    let cancelled = false;

    void api.getState().then((st) => {
      if (!cancelled && st) setState(st);
    });

    const off = api.onStateUpdated((st) => {
      if (!cancelled && st) setState(st);
    });

    return () => {
      cancelled = true;
      off?.();
    };
  }, []);

  const stroke = dark ? "#ffffff" : "#161616";
  const halo = dark ? "rgba(0,0,0,0.72)" : "rgba(255,255,255,0.88)";
  const pillFill = dark ? "#161616" : "#ffffff";
  const pillStroke = dark ? "#383838" : "#d4d4d8";
  const badgeStyle = dark
    ? "bg-[#161616]/95 text-white border-[#383838]"
    : "bg-white/95 text-neutral-900 border-neutral-300";

  return (
    <div className="fixed inset-0 pointer-events-none select-none overflow-hidden font-sans">
      <svg className="fixed inset-0 w-full h-full pointer-events-none">
        <defs>
          <marker
            id="constdive-arrowhead-halo"
            markerWidth="10"
            markerHeight="10"
            refX="7"
            refY="3.5"
            orient="auto"
          >
            <polygon points="0 0, 8 3.5, 0 7" fill={halo} />
          </marker>
          <marker
            id="constdive-arrowhead"
            markerWidth="8"
            markerHeight="8"
            refX="6"
            refY="3"
            orient="auto"
          >
            <polygon points="0 0, 7 3, 0 6" fill={stroke} />
          </marker>
        </defs>

        {state.annotations.map((ann) => {
          if (ann.kind === "circle" || ann.kind === "cursor") {
            const r = ann.radius ?? 26;
            return (
              <g key={ann.id}>
                <circle cx={ann.x} cy={ann.y} r={r} fill="none" stroke={halo} strokeWidth={5.5} />
                <circle cx={ann.x} cy={ann.y} r={r} fill="none" stroke={stroke} strokeWidth={2.2} />
                <circle cx={ann.x} cy={ann.y} r={4} fill={stroke} />
                {ann.label && (
                  <g transform={`translate(${ann.x + r + 8}, ${Math.max(12, ann.y - 11)})`}>
                    <rect
                      x={0}
                      y={0}
                      rx={7}
                      height={22}
                      width={Math.min(280, Math.max(52, ann.label.length * 7.1 + 18))}
                      fill={pillFill}
                      stroke={pillStroke}
                    />
                    <text x={9} y={15} fontSize={11} fontWeight={500} fill={stroke}>
                      {ann.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          if (ann.kind === "box") {
            const w = ann.width ?? 80;
            const h = ann.height ?? 36;
            return (
              <g key={ann.id}>
                <rect
                  x={ann.x}
                  y={ann.y}
                  width={w}
                  height={h}
                  rx={8}
                  fill="none"
                  stroke={halo}
                  strokeWidth={5.5}
                />
                <rect
                  x={ann.x}
                  y={ann.y}
                  width={w}
                  height={h}
                  rx={8}
                  fill="none"
                  stroke={stroke}
                  strokeWidth={2.2}
                />
                {ann.label && (
                  <g transform={`translate(${ann.x}, ${Math.max(6, ann.y - 26)})`}>
                    <rect
                      x={0}
                      y={0}
                      rx={6}
                      height={21}
                      width={Math.min(260, Math.max(48, ann.label.length * 7 + 16))}
                      fill={pillFill}
                      stroke={pillStroke}
                    />
                    <text x={8} y={14} fontSize={11} fontWeight={500} fill={stroke}>
                      {ann.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          if (ann.kind === "arrow") {
            const x2 = ann.x2 ?? ann.x + 48;
            const y2 = ann.y2 ?? ann.y + 48;
            return (
              <g key={ann.id}>
                <line
                  x1={ann.x}
                  y1={ann.y}
                  x2={x2}
                  y2={y2}
                  stroke={halo}
                  strokeWidth={5.5}
                  strokeLinecap="round"
                  markerEnd="url(#constdive-arrowhead-halo)"
                />
                <line
                  x1={ann.x}
                  y1={ann.y}
                  x2={x2}
                  y2={y2}
                  stroke={stroke}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                  markerEnd="url(#constdive-arrowhead)"
                />
                {ann.label && (
                  <g transform={`translate(${ann.x - 10}, ${Math.max(8, ann.y - 26)})`}>
                    <rect
                      x={0}
                      y={0}
                      rx={6}
                      height={21}
                      width={Math.min(260, Math.max(48, ann.label.length * 7 + 16))}
                      fill={pillFill}
                      stroke={pillStroke}
                    />
                    <text x={8} y={14} fontSize={11} fontWeight={500} fill={stroke}>
                      {ann.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          if (ann.kind === "line") {
            return (
              <g key={ann.id}>
                <line
                  x1={ann.x}
                  y1={ann.y}
                  x2={ann.x2 ?? ann.x}
                  y2={ann.y2 ?? ann.y}
                  stroke={halo}
                  strokeWidth={5}
                  strokeLinecap="round"
                />
                <line
                  x1={ann.x}
                  y1={ann.y}
                  x2={ann.x2 ?? ann.x}
                  y2={ann.y2 ?? ann.y}
                  stroke={stroke}
                  strokeWidth={2.2}
                  strokeLinecap="round"
                />
              </g>
            );
          }

          if (ann.kind === "step") {
            return (
              <g key={ann.id} transform={`translate(${ann.x}, ${ann.y})`}>
                <circle cx={0} cy={0} r={13} fill={stroke} stroke={halo} strokeWidth={3} />
                <text
                  x={0}
                  y={4}
                  textAnchor="middle"
                  fontSize={11}
                  fontWeight={700}
                  fill={pillFill}
                >
                  {ann.stepNumber ?? 1}
                </text>
                {ann.label && (
                  <g transform="translate(18, -11)">
                    <rect
                      x={0}
                      y={0}
                      rx={7}
                      height={22}
                      width={Math.min(280, Math.max(52, ann.label.length * 7 + 16))}
                      fill={pillFill}
                      stroke={pillStroke}
                    />
                    <text x={8} y={15} fontSize={11} fontWeight={500} fill={stroke}>
                      {ann.label}
                    </text>
                  </g>
                )}
              </g>
            );
          }

          return (
            <g key={ann.id} transform={`translate(${ann.x}, ${ann.y})`}>
              <rect
                x={0}
                y={0}
                rx={7}
                height={24}
                width={Math.min(320, Math.max(56, (ann.label || "").length * 7.2 + 18))}
                fill={pillFill}
                stroke={pillStroke}
              />
              <text x={9} y={16} fontSize={11} fontWeight={500} fill={stroke}>
                {ann.label || ""}
              </text>
            </g>
          );
        })}
      </svg>

      {state.showNumbers &&
        state.uiaElements.map((el, idx) => {
          const [x, y] = el.rect;
          const num = idx + 1;
          return (
            <div
              key={`${el.handle}-${num}`}
              style={{
                left: `${Math.max(4, x)}px`,
                top: `${Math.max(4, y)}px`,
              }}
              className={`fixed px-1.5 py-0.5 rounded-md border text-[10px] font-semibold tabular-nums shadow-sm pointer-events-none ${badgeStyle}`}
            >
              {num}
            </div>
          );
        })}
    </div>
  );
}
