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

// A stop this close to the end is no stop: the list goes to the end and stays out of the held state.
export const STOP_END_TOLERANCE = 4;

// A held list is at the end only when nothing is left below: the rest of what arrived may be
// shorter than the slack.
export function endSlack(slack: number, stopped: boolean) {
  "worklet";
  return stopped ? 0 : slack;
}

// Whether a stop at the first line hides anything at all.
export function stopHidesEnd(stop: number, end: number) {
  return end - stop > STOP_END_TOLERANCE;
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

// Replies that arrive while the chat is open stop where reading starts (the New line, the first
// reply of a run) when they are taller than the room. Off for now: which replies were already read
// can't be told well enough, and a stop at a reply that was there before the chat opened looks like a
// wrong place, so every arrival follows the end.
export const READING_STOPS = false;

// A single reply taller than the room stops with its first line under the header, like a batch.
// Set to false and a single reply follows the end however tall it is.
export const PROTECT_SINGLE_LONG_REPLY = true;
const FIRST_LINE_TOLERANCE = 1;

export const ARRIVAL_FOLLOW_OVERFLOW = 96;
const FOLLOW_ROOM_SHARE = 1 / 3;

// How far a measured arrival may run past the room and still be followed to its end: a third of
// the room, and never less than the fixed allowance. Only taller arrivals stop at their first line.
export function arrivalAllowance(room: number) {
  return Number.isFinite(room) && room > 0
    ? Math.max(ARRIVAL_FOLLOW_OVERFLOW, room * FOLLOW_ROOM_SHARE)
    : ARRIVAL_FOLLOW_OVERFLOW;
}

export function arrivalOverflow(end: number, firsts: readonly number[], header: number, gap: number, scroll: number) {
  if (!Number.isFinite(scroll) || !Number.isFinite(header) || !Number.isFinite(gap) || Number.isNaN(end)) return null;
  for (const first of firsts) {
    if (!Number.isFinite(first) || first < scroll + header - FIRST_LINE_TOLERANCE) continue;
    const limit = first - header - gap;
    return { limit, overflow: end - limit };
  }
  return null;
}

export function arrivalStop(
  end: number,
  firsts: readonly number[],
  header: number,
  gap: number,
  scroll: number,
  allowance = 0,
) {
  const over = arrivalOverflow(end, firsts, header, gap, scroll);
  if (!over || over.overflow <= Math.max(0, allowance)) return null;
  return Math.max(0, over.limit, scroll);
}

export const LEAD_ROOM_SHARE = 1 / 3;

export function stopWithLead(stop: number, leadTop: number, header: number, gap: number, scroll: number, room: number) {
  const lifted = leadTop - header - gap;
  if (!Number.isFinite(lifted) || lifted >= stop || stop - lifted > room * LEAD_ROOM_SHARE) return stop;
  return Math.max(0, lifted, scroll);
}

// A list held at a first line keeps that line under the header while its rows are measured again
// (cards and words that take their size late). The line is the one placed nearest the held stop.
// Null when the stop still stands where it is.
export function heldStopAgain(held: number, firsts: readonly number[], header: number, gap: number, end: number) {
  let best: number | null = null;
  for (const first of firsts) {
    if (!Number.isFinite(first)) continue;
    const limit = Math.max(0, Math.min(end, first - header - gap));
    if (best === null || Math.abs(limit - held) < Math.abs(best - held)) best = limit;
  }
  return best === null || Math.abs(best - held) <= STOP_END_TOLERANCE ? null : best;
}

export function arrivalReadFrom(
  newLineRowId: string | null,
  arrivedReplyIds: readonly string[],
  protectSingle: boolean,
) {
  const readFrom = newLineRowId ? [newLineRowId] : [];
  const first = arrivedReplyIds.length > (protectSingle ? 0 : 1) ? arrivedReplyIds[0] : undefined;
  if (first && !readFrom.includes(first)) readFrom.push(first);
  return readFrom;
}

export function openLanding(scroll: number, end: number, unread: boolean, slack: number, bareEnd = Number.NaN) {
  if (!Number.isFinite(scroll) || !Number.isFinite(end)) return null;
  if (scroll > end + FIRST_LINE_TOLERANCE) return end;
  if (Math.abs(scroll - bareEnd) <= FIRST_LINE_TOLERANCE && end - scroll > FIRST_LINE_TOLERANCE) return end;
  if (unread && scroll >= end - slack && Math.abs(end - scroll) > FIRST_LINE_TOLERANCE) return end;
  return null;
}
