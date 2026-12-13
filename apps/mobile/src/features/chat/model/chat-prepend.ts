// Points of height that count as no difference when a prepend is measured, and the share of the
// added height allowed on top: a finger on the list or a move to the end shifts the offset a
// little in the same frames.
export const PREPEND_SLACK = 4;
const PREPEND_SHARE = 0.1;

// Rows put above the ones already listed, as when the server's history lands on top of the kept
// tail. The first old row still in the list is the mark: added is how many more rows stand above
// it now. keptFirst is false when the old first row itself is gone, as when it was regrouped.
export function rowsPutAbove(before: readonly { id: string }[], after: readonly { id: string }[]) {
  const first = before[0];
  if (!first || after[0]?.id === first.id) return null;
  const places = new Map(after.map((row, index) => [row.id, index]));
  for (const [index, row] of before.entries()) {
    const place = places.get(row.id);
    if (place === undefined) continue;
    return place > index ? { added: place - index, keptFirst: index === 0 } : null;
  }
  return null;
}

// How the list answered rows put above it, from how much the content grew and how far the offset
// moved: "kept" moved with the added height so the same line stays, "missed" stayed put and now
// shows older rows, "partly" anything between.
export function prependAnswer(grew: number, moved: number) {
  if (grew <= PREPEND_SLACK) return "none";
  const slack = Math.max(PREPEND_SLACK, grew * PREPEND_SHARE);
  if (Math.abs(moved - grew) <= slack) return "kept";
  if (Math.abs(moved) <= slack) return "missed";
  return "partly";
}

export const OLDER_STILL_FRAMES = 2;
export const OLDER_WAIT_MAX_MS = 3000;
const OLDER_STILL_TRAVEL = 1;

export interface OlderLoadSignals {
  dragging: boolean;
  gliding: boolean;
  fixing: boolean;
  travel: number;
}

export function olderLoadWaits({ dragging, gliding, fixing, travel }: OlderLoadSignals): boolean {
  if (fixing) return true;
  if (dragging) return false;
  return gliding || Math.abs(travel) > OLDER_STILL_TRAVEL;
}

export function olderLoadStep(stillFrames: number, waited: number, waits: boolean): number | "load" {
  const still = waits ? 0 : stillFrames + 1;
  return still >= OLDER_STILL_FRAMES || waited >= OLDER_WAIT_MAX_MS ? "load" : still;
}

export function prependRefix(
  answer: ReturnType<typeof prependAnswer>,
  offset: number,
  grew: number,
  dragging: boolean,
) {
  return answer === "missed" && !dragging ? offset + grew : null;
}
