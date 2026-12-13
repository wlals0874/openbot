export function arrivalDelay(index: number, count: number) {
  return count >= 3 && count <= 5 ? index * 45 : 0;
}

// A list that stopped at the first bubble of what arrived keeps the button while anything is below.
export function latestButtonVisible(distance: number, visible: boolean, show: number, hide: number, stopped = false) {
  "worklet";
  if (stopped) return distance > 0;
  return distance > (visible ? hide : show);
}

// Stop at the first new row if the batch cannot fit in the viewport.
export function arrivalDestination(end: number, first: number, header: number) {
  return Math.max(0, Math.min(end, first - header));
}

// A single reply taller than the room stops with its first line under the header, like a batch.
// Set to false and a single reply follows the end however tall it is.
export const PROTECT_SINGLE_LONG_REPLY = true;
const FIRST_LINE_TOLERANCE = 1;

// Where the list stops so reading can start at the first line, or null when it follows the end.
// firsts are the tops of the rows reading may start from, in order. One whose first line is already
// under the header was read, or followed while it grew: the list never moves back for it.
export function arrivalStop(end: number, firsts: readonly number[], header: number, gap: number, scroll: number) {
  if (!Number.isFinite(scroll) || !Number.isFinite(header) || !Number.isFinite(gap) || Number.isNaN(end)) return null;
  for (const first of firsts) {
    if (!Number.isFinite(first) || first < scroll + header - FIRST_LINE_TOLERANCE) continue;
    const limit = first - header - gap;
    if (end <= limit) return null;
    return Math.max(0, limit, scroll);
  }
  return null;
}
