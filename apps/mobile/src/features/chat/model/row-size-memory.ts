import { isDynamicRecord } from "@openbot/contracts/runtime-values";

// The height each row had when it was last measured, kept across openings of the same conversation
// and, through row-size-file, across launches. A row not measured yet starts at that height instead of the list's flat guess,
// so the measure that follows changes nothing above it and nothing jumps. Heights hold only for the
// width and type size they were measured at: a rotation or a new text size starts over. The row is
// always measured again; a height kept here is only where it starts.

const KEPT_SCOPES = 8;
const KEPT_ROWS = 4000;

export type RowSizeMemory = Map<string, Map<string, number>>;

export function rowSizeScope(conversation: string, width: number, fontScale: number): string {
  return `${conversation}|${Math.round(width)}|${Math.round(fontScale * 100)}`;
}

export function createRowSizeMemory(): RowSizeMemory {
  return new Map();
}

export function rememberRowSize(memory: RowSizeMemory, scope: string, id: string, size: number) {
  if (!(size > 0)) return;
  let rows = memory.get(scope);
  if (rows) memory.delete(scope);
  else rows = new Map();
  // The newest scope last, so the oldest is the first one let go.
  memory.set(scope, rows);
  while (memory.size > KEPT_SCOPES) {
    const oldest = memory.keys().next().value;
    if (oldest === undefined) break;
    memory.delete(oldest);
  }
  rows.delete(id);
  rows.set(id, size);
  while (rows.size > KEPT_ROWS) {
    const oldest = rows.keys().next().value;
    if (oldest === undefined) break;
    rows.delete(oldest);
  }
}

// What is written down for the next launch: the newest rows of each scope, newest scope last. Only
// row ids and heights, no content.
export type SavedRowSizes = { v: 1; scopes: [string, [string, number][]][] };
const SAVED_ROWS = 400;

export function saveRowSizes(memory: RowSizeMemory, perScope = SAVED_ROWS): SavedRowSizes {
  const scopes: SavedRowSizes["scopes"] = [];
  for (const [scope, rows] of memory) scopes.push([scope, [...rows].slice(-perScope)]);
  return { v: 1, scopes };
}

// Anything not in the saved shape is skipped: a bad file only means rows start at the flat guess.
export function restoreRowSizes(memory: RowSizeMemory, saved: unknown) {
  if (!isDynamicRecord(saved) || saved.v !== 1 || !Array.isArray(saved.scopes)) return;
  for (const entry of saved.scopes) {
    if (!Array.isArray(entry) || typeof entry[0] !== "string" || !Array.isArray(entry[1])) continue;
    for (const row of entry[1]) {
      if (Array.isArray(row) && typeof row[0] === "string" && typeof row[1] === "number")
        rememberRowSize(memory, entry[0], row[0], row[1]);
    }
  }
}

export function keptRowSize(memory: RowSizeMemory, scope: string, id: string): number | undefined {
  return memory.get(scope)?.get(id);
}

// What the diagnostic tells of the rows measured since the last report: how many changed from where
// they started, and the largest change. No row's content goes in.
export type RemeasureSummary = { count: number; maxDelta: number };

export function addRemeasure(summary: RemeasureSummary, previous: number, size: number): RemeasureSummary {
  const delta = Math.abs(size - previous);
  if (delta < 0.5) return summary;
  return { count: summary.count + 1, maxDelta: Math.max(summary.maxDelta, Math.round(delta)) };
}

export const NO_REMEASURE: RemeasureSummary = { count: 0, maxDelta: 0 };
