export function arrivalDelay(index: number, count: number) {
  return count >= 3 && count <= 5 ? index * 45 : 0;
}

// One rule for "at the end", shared by the keyboard lift, follow, the end state and the latest
// button: a list resting a little above the end, or one a streaming reply has just outgrown, still
// counts.
export const END_SLACK = 48;

// How far the end of the content is below the clear part of the viewport.
export function endDistance(content: number, viewport: number, scroll: number, obstruction: number) {
  "worklet";
  return content - scroll - viewport + obstruction;
}

// A list stopped at the first line of what arrived is held there until it follows the end again.
export function stopHolds(stopped: boolean, following: boolean) {
  "worklet";
  return stopped && !following;
}

// A held list is at the end only when nothing is left below: the rest of what arrived may be
// shorter than the slack.
export function endSlack(slack: number, stopped: boolean) {
  "worklet";
  return stopped ? 0 : slack;
}

// What the end state is told. An end read under a stop is named apart, so one read before the stop
// began can be told from it when it is delivered a frame later.
export type EndNotice = "away" | "end" | "stopEnd";

export function endNotice(distance: number, slack: number, stopped: boolean): EndNotice {
  "worklet";
  if (distance > endSlack(slack, stopped)) return "away";
  return stopped ? "stopEnd" : "end";
}

// Whether a delivered notice still means the end. stopped is the stop as it is now.
export function endNoticeStands(notice: EndNotice, stopped: boolean) {
  return notice === "stopEnd" || (notice === "end" && !stopped);
}

// A list that stopped at the first bubble of what arrived keeps the button while anything is below.
export function latestButtonVisible(distance: number, visible: boolean, show: number, hide: number, stopped = false) {
  "worklet";
  return distance > endSlack(visible ? hide : show, stopped);
}

// The condition the screen draws the latest button on. detached is a window of older rows.
export function latestButtonShown(detached: boolean, atBottom: boolean, farFromLatest: boolean) {
  return detached || (!atBottom && farFromLatest);
}

// The rows reading may still start from: the ones the person left by going to the latest message
// no longer stop the list, whatever else joins or leaves the guard afterwards.
export function readingCandidates(ids: readonly string[], released: readonly string[]) {
  return released.length ? ids.filter((id) => !released.includes(id)) : ids;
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
