import type { FileMutationRecord } from "../../vite-env";

export interface DiffStats {
  added: number;
  removed: number;
}

const diffStatsCache = new WeakMap<FileMutationRecord, DiffStats>();

export function getMutationDiffStats(m: FileMutationRecord): DiffStats {
  if (diffStatsCache.has(m)) {
    return diffStatsCache.get(m)!;
  }

  let stats: DiffStats;
  const prev = m.previousContent;
  const next = m.newContent;

  if (m.operation === "create" || prev === null || prev === undefined) {
    const lines = next !== null && next !== undefined ? next.split(/\r?\n/).length : 0;
    stats = { added: Math.max(1, lines), removed: 0 };
  } else if (m.operation === "delete" || next === null || next === undefined) {
    const lines = prev !== null && prev !== undefined ? prev.split(/\r?\n/).length : 0;
    stats = { added: 0, removed: Math.max(1, lines) };
  } else if (prev === next) {
    stats = { added: 0, removed: 0 };
  } else {
    const oldLines = prev.split(/\r?\n/);
    const newLines = next.split(/\r?\n/);
    let prefix = 0;
    while (
      prefix < oldLines.length &&
      prefix < newLines.length &&
      oldLines[prefix] === newLines[prefix]
    ) {
      prefix++;
    }
    let suffixOld = oldLines.length - 1;
    let suffixNew = newLines.length - 1;
    while (
      suffixOld >= prefix &&
      suffixNew >= prefix &&
      oldLines[suffixOld] === newLines[suffixNew]
    ) {
      suffixOld--;
      suffixNew--;
    }
    stats = {
      added: Math.max(0, suffixNew - prefix + 1),
      removed: Math.max(0, suffixOld - prefix + 1),
    };
  }

  diffStatsCache.set(m, stats);
  return stats;
}
