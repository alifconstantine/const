const MAX_SUBPATHS = 64;
const MAX_TOTAL_POINTS = 3000;

type Point = [number, number];

function pushPoint(subpath: Point[], x: number, y: number, totalCounter: { count: number }): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || totalCounter.count >= MAX_TOTAL_POINTS) return;
  const rx = Math.round(x);
  const ry = Math.round(y);
  const prev = subpath[subpath.length - 1];
  if (prev && prev[0] === rx && prev[1] === ry) return;
  subpath.push([rx, ry]);
  totalCounter.count += 1;
}

function sampleQuadBezier(
  p0x: number,
  p0y: number,
  cx: number,
  cy: number,
  p2x: number,
  p2y: number,
  samples: number,
  subpath: Point[],
  totalCounter: { count: number },
): void {
  const n = Math.max(4, samples);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    const x = mt * mt * p0x + 2 * mt * t * cx + t * t * p2x;
    const y = mt * mt * p0y + 2 * mt * t * cy + t * t * p2y;
    pushPoint(subpath, x, y, totalCounter);
  }
}

function sampleCubicBezier(
  p0x: number,
  p0y: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  p3x: number,
  p3y: number,
  samples: number,
  subpath: Point[],
  totalCounter: { count: number },
): void {
  const n = Math.max(6, samples);
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const mt = 1 - t;
    const mt2 = mt * mt;
    const t2 = t * t;
    const x = mt2 * mt * p0x + 3 * mt2 * t * c1x + 3 * mt * t2 * c2x + t2 * t * p3x;
    const y = mt2 * mt * p0y + 3 * mt2 * t * c1y + 3 * mt * t2 * c2y + t2 * t * p3y;
    pushPoint(subpath, x, y, totalCounter);
  }
}

function tokenizeSvgPath(d: string): string[] {
  const tokens: string[] = [];
  const re = /([a-zA-Z])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(d)) !== null) {
    tokens.push(m[0]!);
  }
  return tokens;
}

/**
 * Compiles an SVG path string (`M/m/L/l/H/h/V/v/Q/q/T/t/C/c/S/s/Z/z`) into
 * one or more mouse-ready `[x, y]` polylines bounded safely for Win32 SendInput.
 */
export function sampleSvgPathToPolylines(d: string, curveSamples = 14): Point[][] {
  if (!d || typeof d !== "string") return [];
  const tokens = tokenizeSvgPath(d);
  if (tokens.length === 0) return [];

  const strokes: Point[][] = [];
  const totalCounter = { count: 0 };
  let curStroke: Point[] = [];

  let i = 0;
  let cmd = "";
  let cx = 0;
  let cy = 0;
  let startX = 0;
  let startY = 0;
  let prevCtrlX: number | null = null;
  let prevCtrlY: number | null = null;
  let prevCmd = "";

  const isCmd = (tok: string | undefined): boolean => Boolean(tok && /^[a-zA-Z]$/.test(tok));
  const readNum = (): number | null => {
    if (i >= tokens.length || isCmd(tokens[i])) return null;
    const n = Number(tokens[i++]);
    return Number.isFinite(n) ? n : null;
  };
  const flushStroke = () => {
    if (curStroke.length >= 2 && strokes.length < MAX_SUBPATHS) {
      strokes.push(curStroke);
    }
    curStroke = [];
  };

  while (i < tokens.length && totalCounter.count < MAX_TOTAL_POINTS && strokes.length < MAX_SUBPATHS) {
    if (isCmd(tokens[i])) {
      cmd = tokens[i++]!;
      if (cmd === "Z" || cmd === "z") {
        if (curStroke.length > 0) {
          pushPoint(curStroke, startX, startY, totalCounter);
          flushStroke();
        }
        cx = startX;
        cy = startY;
        prevCtrlX = null;
        prevCtrlY = null;
        prevCmd = cmd;
        continue;
      }
    } else if (!cmd) {
      i += 1;
      continue;
    }

    const upper = cmd.toUpperCase();
    const rel = cmd !== upper;

    if (upper === "M") {
      const x = readNum();
      const y = readNum();
      if (x === null || y === null) break;
      flushStroke();
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      startX = cx;
      startY = cy;
      pushPoint(curStroke, cx, cy, totalCounter);
      prevCtrlX = null;
      prevCtrlY = null;
      prevCmd = cmd;
      // Subsequent coordinate pairs after M/m are treated as implicit L/l per SVG spec
      cmd = rel ? "l" : "L";
      continue;
    }

    if (upper === "L") {
      const x = readNum();
      const y = readNum();
      if (x === null || y === null) break;
      const prevX = cx;
      const prevY = cy;
      cx = rel ? cx + x : x;
      cy = rel ? cy + y : y;
      if (curStroke.length === 0) pushPoint(curStroke, prevX, prevY, totalCounter);
      pushPoint(curStroke, cx, cy, totalCounter);
      prevCtrlX = null;
      prevCtrlY = null;
      prevCmd = cmd;
      continue;
    }

    if (upper === "H") {
      const x = readNum();
      if (x === null) break;
      const prevX = cx;
      const prevY = cy;
      cx = rel ? cx + x : x;
      if (curStroke.length === 0) pushPoint(curStroke, prevX, prevY, totalCounter);
      pushPoint(curStroke, cx, cy, totalCounter);
      prevCtrlX = null;
      prevCtrlY = null;
      prevCmd = cmd;
      continue;
    }

    if (upper === "V") {
      const y = readNum();
      if (y === null) break;
      const prevX = cx;
      const prevY = cy;
      cy = rel ? cy + y : y;
      if (curStroke.length === 0) pushPoint(curStroke, prevX, prevY, totalCounter);
      pushPoint(curStroke, cx, cy, totalCounter);
      prevCtrlX = null;
      prevCtrlY = null;
      prevCmd = cmd;
      continue;
    }

    if (upper === "Q") {
      const x1 = readNum();
      const y1 = readNum();
      const x2 = readNum();
      const y2 = readNum();
      if (x1 === null || y1 === null || x2 === null || y2 === null) break;
      const ax1 = rel ? cx + x1 : x1;
      const ay1 = rel ? cy + y1 : y1;
      const ax2 = rel ? cx + x2 : x2;
      const ay2 = rel ? cy + y2 : y2;
      if (curStroke.length === 0) pushPoint(curStroke, cx, cy, totalCounter);
      sampleQuadBezier(cx, cy, ax1, ay1, ax2, ay2, curveSamples, curStroke, totalCounter);
      cx = ax2;
      cy = ay2;
      prevCtrlX = ax1;
      prevCtrlY = ay1;
      prevCmd = cmd;
      continue;
    }

    if (upper === "T") {
      const x2 = readNum();
      const y2 = readNum();
      if (x2 === null || y2 === null) break;
      const wasQuad = prevCmd.toUpperCase() === "Q" || prevCmd.toUpperCase() === "T";
      const ax1: number = wasQuad && prevCtrlX !== null ? 2 * cx - prevCtrlX : cx;
      const ay1: number = wasQuad && prevCtrlY !== null ? 2 * cy - prevCtrlY : cy;
      const ax2 = rel ? cx + x2 : x2;
      const ay2 = rel ? cy + y2 : y2;
      if (curStroke.length === 0) pushPoint(curStroke, cx, cy, totalCounter);
      sampleQuadBezier(cx, cy, ax1, ay1, ax2, ay2, curveSamples, curStroke, totalCounter);
      cx = ax2;
      cy = ay2;
      prevCtrlX = ax1;
      prevCtrlY = ay1;
      prevCmd = cmd;
      continue;
    }

    if (upper === "C") {
      const x1 = readNum();
      const y1 = readNum();
      const x2 = readNum();
      const y2 = readNum();
      const x3 = readNum();
      const y3 = readNum();
      if (x1 === null || y1 === null || x2 === null || y2 === null || x3 === null || y3 === null) {
        break;
      }
      const ax1 = rel ? cx + x1 : x1;
      const ay1 = rel ? cy + y1 : y1;
      const ax2 = rel ? cx + x2 : x2;
      const ay2 = rel ? cy + y2 : y2;
      const ax3 = rel ? cx + x3 : x3;
      const ay3 = rel ? cy + y3 : y3;
      if (curStroke.length === 0) pushPoint(curStroke, cx, cy, totalCounter);
      sampleCubicBezier(cx, cy, ax1, ay1, ax2, ay2, ax3, ay3, curveSamples, curStroke, totalCounter);
      cx = ax3;
      cy = ay3;
      prevCtrlX = ax2;
      prevCtrlY = ay2;
      prevCmd = cmd;
      continue;
    }

    if (upper === "S") {
      const x2 = readNum();
      const y2 = readNum();
      const x3 = readNum();
      const y3 = readNum();
      if (x2 === null || y2 === null || x3 === null || y3 === null) break;
      const wasCubic = prevCmd.toUpperCase() === "C" || prevCmd.toUpperCase() === "S";
      const ax1: number = wasCubic && prevCtrlX !== null ? 2 * cx - prevCtrlX : cx;
      const ay1: number = wasCubic && prevCtrlY !== null ? 2 * cy - prevCtrlY : cy;
      const ax2 = rel ? cx + x2 : x2;
      const ay2 = rel ? cy + y2 : y2;
      const ax3 = rel ? cx + x3 : x3;
      const ay3 = rel ? cy + y3 : y3;
      if (curStroke.length === 0) pushPoint(curStroke, cx, cy, totalCounter);
      sampleCubicBezier(cx, cy, ax1, ay1, ax2, ay2, ax3, ay3, curveSamples, curStroke, totalCounter);
      cx = ax3;
      cy = ay3;
      prevCtrlX = ax2;
      prevCtrlY = ay2;
      prevCmd = cmd;
      continue;
    }

    // Unknown/unsupported SVG command: advance if stalled
    if (!isCmd(tokens[i])) i += 1;
  }

  flushStroke();
  return strokes;
}

export function sampleCirclePolyline(
  cx: number,
  cy: number,
  radius: number,
  segments = 36,
): Point[] {
  const safeR = Math.max(4, Math.min(2000, radius));
  const steps = Math.max(12, Math.min(96, Math.round(segments)));
  const pts: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * Math.PI * 2;
    const x = Math.round(cx + Math.cos(theta) * safeR);
    const y = Math.round(cy + Math.sin(theta) * safeR);
    const prev = pts[pts.length - 1];
    if (!prev || prev[0] !== x || prev[1] !== y) {
      pts.push([x, y]);
    }
  }
  return pts;
}

export function sampleRectPolyline(
  x: number,
  y: number,
  width: number,
  height: number,
): Point[] {
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  const x1 = Math.round(x + Math.max(4, width));
  const y1 = Math.round(y + Math.max(4, height));
  return [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ];
}
