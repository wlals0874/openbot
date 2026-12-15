import type { MotionRequest } from "./chat-motion-policy";

// A sent message leaves the composer as a ghost of its own words and flies to its row. What the ghost
// shows on the way, when its row takes over, and which send a late callback may still close is decided
// here, so the ghost and its tests run the same rules.
export const BUBBLE_PADDING_X = 16;
export const BUBBLE_PADDING_Y = 12;
export const LANDING_TOLERANCE = 0.5;
export const LANDED_PROGRESS = 0.999;
// The bubble holds the composer's lines when its row is as tall and as wide as they are, this closely.
const SAME_WRAP_SLACK = 2;
// Lines the bubble may break elsewhere replace the composer's once, this far into the flight and with
// the ghost this close to the bubble's width. At 0 and Infinity, as now, the bubble's lines show as soon
// as they are ready: the ghost takes the bubble's own shape as it leaves and flies in it, so its landing
// is the last thing that moves. Late in the flight (0.8 and 2) the new breaks showed just before landing.
export const SEND_SWAP_PROGRESS = 0;
export const SEND_SWAP_WIDTH = Number.POSITIVE_INFINITY;
export const WRAP_UNKNOWN = 0;
export const WRAP_SAME = 1;
export const WRAP_DIFFERS = 2;

export type GhostFrame = { x: number; y: number; width: number; height: number };

export type GhostLines = {
  text: string;
  lines: number;
  visibleLines: number;
  textWidth: number;
  lineHeight: number;
  textTop: number;
};

// Where the ghost starts: around the lines the composer shows, from the text to the card's far edge.
export function composerFrame(
  field: GhostFrame,
  cardRight: number,
  shown: Pick<GhostLines, "visibleLines" | "textWidth" | "lineHeight" | "textTop">,
): GhostFrame {
  "worklet";
  const x = field.x - BUBBLE_PADDING_X;
  return {
    x,
    y: field.y + shown.textTop - BUBBLE_PADDING_Y,
    width: Math.max(shown.textWidth + BUBBLE_PADDING_X * 2, cardRight - x),
    height: shown.visibleLines * shown.lineHeight + BUBBLE_PADDING_Y * 2,
  };
}

export function flightGap(from: GhostFrame, now: GhostFrame): GhostFrame {
  "worklet";
  return { x: from.x - now.x, y: from.y - now.y, width: from.width - now.width, height: from.height - now.height };
}

// The width can close ahead of the place (widthP), which lets the far edge dip in and come back.
export function flightBox(now: GhostFrame, gap: GhostFrame, p: number, widthP = p): GhostFrame {
  "worklet";
  const rest = 1 - p;
  return {
    x: now.x + gap.x * rest,
    y: now.y + gap.y * rest,
    width: now.width + gap.width * (1 - widthP),
    height: now.height + gap.height * rest,
  };
}

// The ghost covers its row exactly, so the row can show in its place.
export function flightLanded(box: GhostFrame, now: GhostFrame, p: number): boolean {
  "worklet";
  if (p < LANDED_PROGRESS) return false;
  const off = Math.max(
    Math.abs(box.x - now.x),
    Math.abs(box.y - now.y),
    Math.abs(box.width - now.width),
    Math.abs(box.height - now.height),
  );
  return off <= LANDING_TOLERANCE;
}

// Lines the composer had scrolled slide to their place in the bubble as the ghost opens. Both copies of
// the words take this shift, so a line keeps its baseline when one copy gives way to the other.
export function sendWordsShift(scroll: number, p: number): number {
  "worklet";
  return -scroll * (1 - Math.min(1, Math.max(0, p)));
}

// The row the composer's lines would fill, and whether the sender broke every one of them. The bubble is
// not as wide as the field, so a line the field wrapped may end on another word in a row of this very size.
export type SendWrap = { width: number; height: number; typed: boolean };

export function composerWrap(lines: Pick<GhostLines, "text" | "lines" | "textWidth" | "lineHeight">): SendWrap {
  return {
    width: lines.textWidth + BUBBLE_PADDING_X * 2,
    height: lines.lines * lines.lineHeight + BUBBLE_PADDING_Y * 2,
    typed: lines.text.split("\n").length === lines.lines,
  };
}

// Which copy of the words the ghost shows. `swapped` only ever turns on: the composer's lines never
// come back, whatever the row measures next.
export type SendWords = { wrap: number; swapped: boolean; fade: number };

export const SEND_WORDS: SendWords = { wrap: WRAP_UNKNOWN, swapped: false, fade: 0 };

export type SendWordsFrame = {
  // The row as measured this frame, or null when it can't be.
  row: { width: number; height: number } | null;
  // The row has handed over the lines it shows.
  ready: boolean;
  // The share of the crossfade this frame covers.
  fade: number;
  progress: number;
  // The width the ghost still has to close.
  widthLeft: number;
};

// Lines that are surely the same in the bubble crossfade in place as soon as the bubble's are ready.
// Any others would show two layouts at once, so the bubble's replace them in one frame, late in the
// flight. Lines that are not ready by then stay the composer's until the row itself takes over at landing.
export function sendWordsStep(words: SendWords, composer: SendWrap, frame: SendWordsFrame): SendWords {
  "worklet";
  if (words.swapped) return words;
  let wrap = words.wrap;
  // A row measured again can turn out to differ. It is never taken back as the same.
  if (frame.row && wrap !== WRAP_DIFFERS)
    wrap =
      composer.typed &&
      Math.abs(frame.row.height - composer.height) <= SAME_WRAP_SLACK &&
      Math.abs(frame.row.width - composer.width) <= SAME_WRAP_SLACK
        ? WRAP_SAME
        : WRAP_DIFFERS;
  if (frame.ready && wrap === WRAP_SAME) {
    const fade = Math.min(1, words.fade + frame.fade);
    return { wrap, swapped: fade >= 1, fade };
  }
  // A crossfade the row cut short ends at once: its two copies no longer match.
  const swapped =
    frame.ready &&
    wrap === WRAP_DIFFERS &&
    frame.row !== null &&
    (words.fade > 0 || (frame.progress >= SEND_SWAP_PROGRESS && Math.abs(frame.widthLeft) <= SEND_SWAP_WIDTH));
  return swapped || wrap !== words.wrap ? { wrap, swapped, fade: words.fade } : words;
}

export function composerWordsOpacity(words: SendWords): number {
  "worklet";
  if (words.swapped) return 0;
  return words.wrap === WRAP_SAME ? 1 - words.fade : 1;
}

export function bubbleWordsOpacity(words: SendWords): number {
  "worklet";
  if (words.swapped) return 1;
  return words.wrap === WRAP_SAME ? words.fade : 0;
}

// The sends still in flight. Each takes a serial when it opens, and only a callback that holds that
// serial closes it: a timer or a landing left over from an earlier flight leaves a later one alone, even
// one that took its slot or its id.
export type OpenFlight = { id: string; slot: number; serial: number; room: string };
export type FlightBook = { serial: number; open: readonly OpenFlight[] };

export const NO_FLIGHTS: FlightBook = { serial: 0, open: [] };

// A send beyond the slots flies no ghost. A send that opens again under its id replaces its flight.
export function openFlight(
  book: FlightBook,
  id: string,
  room: string,
  slots: number,
): { book: FlightBook; flight: OpenFlight | null } {
  const others = book.open.filter((flight) => flight.id !== id);
  let slot = 0;
  while (others.some((flight) => flight.slot === slot)) slot += 1;
  if (slot >= slots) return { book, flight: null };
  const flight = { id, slot, serial: book.serial + 1, room };
  return { book: { serial: flight.serial, open: [...others, flight] }, flight };
}

export function flightOpen(book: FlightBook, id: string, serial: number): boolean {
  return book.open.some((flight) => flight.id === id && flight.serial === serial);
}

// The same book when that flight is no longer the one open.
export function closeFlight(book: FlightBook, id: string, serial: number): FlightBook {
  if (!flightOpen(book, id, serial)) return book;
  return { serial: book.serial, open: book.open.filter((flight) => flight.id !== id) };
}

// A ghost has no row to land on in another room.
export function flightsOutside(book: FlightBook, room: string): readonly OpenFlight[] {
  return book.open.filter((flight) => flight.room !== room);
}

// The rows that show without a ghost over them, newest last. The same list when nothing is added.
export function revealedWith(shown: string[], ids: readonly string[], max: number): string[] {
  "worklet";
  const added = ids.filter((id) => !shown.includes(id));
  return added.length ? [...shown, ...added].slice(-max) : shown;
}

// A row stays hidden under its ghost until it is revealed. The ghost shows exactly while its row is
// hidden, so the words are on screen once: never twice, and never in neither place.
export function sendRowHidden(revealed: readonly string[] | undefined, flightId: string | undefined): boolean {
  "worklet";
  return !!flightId && !!revealed && !revealed.includes(flightId);
}

export function sendGhostHidden(revealed: readonly string[], id: string): boolean {
  "worklet";
  return revealed.includes(id);
}

// What the list does when a touch ends. A tap takes up the move it held, or looks again for the end it
// was following. A drag or a fling keeps the place the hand chose, and a send still waiting for its row
// moves the list itself.
export function tapResume(
  held: MotionRequest | null,
  resumes: boolean,
  scrolling: boolean,
  following: boolean,
  awaiting: boolean,
): MotionRequest | null {
  if (scrolling || awaiting) return null;
  if (held) return held;
  return resumes && following ? { owner: "resize", push: false } : null;
}
