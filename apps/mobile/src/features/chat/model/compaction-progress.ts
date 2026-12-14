// The share of a running context compaction, estimated from its time as the Mac app does: it nears
// 95% on a curve over the expected time and never claims to be done. Past twice the expected time it
// shows the time spent instead.
export const DEFAULT_COMPACTION_MS = 30_000;
const SLOW_FACTOR = 2;

export type CompactionProgress = { share: number; slowSeconds: number | null };

export function compactionProgress(elapsedMs: number, expectedMs = DEFAULT_COMPACTION_MS): CompactionProgress {
  const elapsed = Math.max(0, elapsedMs);
  const expected = Math.max(1, expectedMs);
  const share = 0.95 * (1 - Math.exp((-2.5 * elapsed) / expected));
  return { share, slowSeconds: elapsed > SLOW_FACTOR * expected ? Math.floor(elapsed / 1000) : null };
}

// Minutes and seconds, as 1:05.
export function compactionClock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
