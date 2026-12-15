import { describe, expect, it } from "vitest";
import { createMotionQueue, type MotionRequest } from "./chat-motion-policy";
import {
  BUBBLE_PADDING_X,
  BUBBLE_PADDING_Y,
  bubbleWordsOpacity,
  closeFlight,
  composerFrame,
  composerWordsOpacity,
  composerWrap,
  type FlightBook,
  flightBox,
  flightGap,
  flightLanded,
  flightOpen,
  flightsOutside,
  type GhostFrame,
  type GhostLines,
  NO_FLIGHTS,
  openFlight,
  revealedWith,
  SEND_SWAP_PROGRESS,
  SEND_SWAP_WIDTH,
  SEND_WORDS,
  type SendWords,
  sendGhostHidden,
  sendRowHidden,
  sendWordsShift,
  sendWordsStep,
  tapResume,
  WRAP_DIFFERS,
  WRAP_SAME,
} from "./send-ghost-policy";

const FRAME = 1000 / 60;
// The crossfade and the push curve the ghost runs on screen.
const SHARPEN_MS = 120;
const PUSH_OMEGA = 17.5;
const LINE = 22;
const TEXT_TOP = 6;
const FIELD: GhostFrame = { x: 60, y: 700, width: 262, height: 34 };
const CARD_RIGHT = 378;
const ROW_RIGHT = 378;
const ROW_BOTTOM = 640;
const SLOTS = 4;
const MAX_REVEALED = 24;

function push(ms: number) {
  const t = (PUSH_OMEGA * Math.max(0, ms)) / 1000;
  return 1 - (1 + t) * Math.exp(-t);
}

function lines(text: string, count: number, textWidth: number): GhostLines {
  return { text, lines: count, visibleLines: Math.min(5, count), textWidth, lineHeight: LINE, textTop: TEXT_TOP };
}

// A right-aligned row holding this many lines of this width.
function rowOf(count: number, textWidth: number): GhostFrame {
  const width = textWidth + BUBBLE_PADDING_X * 2;
  const height = count * LINE + BUBBLE_PADDING_Y * 2;
  return { x: ROW_RIGHT - width, y: ROW_BOTTOM - height, width, height };
}

function lineTop(box: GhostFrame, shift: number, line: number) {
  return box.y + BUBBLE_PADDING_Y + shift + line * LINE;
}

type Send = {
  lines: GhostLines;
  scroll: number;
  row: GhostFrame;
  // When the row hands over its lines, or null when it never does before the ghost lands.
  readyAt: number | null;
  rowAt?: (ms: number) => GhostFrame;
};

// One flight, frame by frame, the way the ghost steps it: measure the row, decide the words, then draw.
function fly(send: Send) {
  const origin = composerFrame(FIELD, CARD_RIGHT, send.lines);
  const composer = composerWrap(send.lines);
  let words = SEND_WORDS;
  let gap: GhostFrame | null = null;
  const frames: {
    ms: number;
    p: number;
    widthLeft: number;
    box: GhostFrame;
    now: GhostFrame;
    words: SendWords;
    composer: number;
    bubble: number;
    shift: number;
    landed: boolean;
  }[] = [];
  for (let n = 0; n < 240; n += 1) {
    const ms = n * FRAME;
    const now = send.rowAt?.(ms) ?? send.row;
    const p = gap ? push(ms) : 0;
    const widthLeft = gap ? gap.width * (1 - p) : origin.width - now.width;
    words = sendWordsStep(words, composer, {
      row: now,
      ready: send.readyAt !== null && ms >= send.readyAt,
      fade: FRAME / SHARPEN_MS,
      progress: p,
      widthLeft,
    });
    gap ??= flightGap(origin, now);
    const box = flightBox(now, gap, p);
    const landed = flightLanded(box, now, p);
    frames.push({
      ms,
      p,
      widthLeft,
      box,
      now,
      words,
      composer: composerWordsOpacity(words),
      bubble: bubbleWordsOpacity(words),
      shift: sendWordsShift(send.scroll, p),
      landed,
    });
    if (landed) break;
  }
  return { origin, frames };
}

type Flown = ReturnType<typeof fly>;

function swapFrames(flown: Flown) {
  return flown.frames.filter((frame, n) => frame.words.swapped && !flown.frames[n - 1]?.words.swapped);
}

// The words are on screen once in every frame: one copy alone, or two copies of the same lines that
// add up to one. The bubble's copy never gives way to the composer's again.
function expectOneCopy(flown: Flown, crossfades: boolean) {
  let shown = 0;
  for (const frame of flown.frames) {
    expect(frame.composer + frame.bubble).toBeCloseTo(1, 6);
    if (!crossfades) expect([0, 1]).toContain(frame.bubble);
    expect(frame.bubble).toBeGreaterThanOrEqual(shown);
    shown = frame.bubble;
  }
}

// Each line the composer showed starts where the composer drew it, and each line of the bubble ends
// where the row draws it, within a point.
function expectBaselines(flown: Flown, send: Send) {
  const first = flown.frames[0];
  const last = flown.frames.at(-1);
  if (!first || !last) throw new Error("no frames");
  expect(first.box).toEqual(flown.origin);
  expect(flown.origin.height).toBe(send.lines.visibleLines * LINE + BUBBLE_PADDING_Y * 2);
  const top = send.scroll / LINE;
  for (let line = top; line < top + send.lines.visibleLines; line += 1) {
    const drawn = FIELD.y + TEXT_TOP + line * LINE - send.scroll;
    expect(Math.abs(lineTop(first.box, first.shift, line) - drawn)).toBeLessThanOrEqual(1);
    expect(drawn).toBeGreaterThanOrEqual(flown.origin.y + BUBBLE_PADDING_Y);
    expect(drawn + LINE).toBeLessThanOrEqual(flown.origin.y + flown.origin.height - BUBBLE_PADDING_Y);
  }
  expect(last.landed).toBe(true);
  for (let line = 0; line < (last.now.height - BUBBLE_PADDING_Y * 2) / LINE; line += 1)
    expect(
      Math.abs(lineTop(last.box, last.shift, line) - (last.now.y + BUBBLE_PADDING_Y + line * LINE)),
    ).toBeLessThanOrEqual(1);
}

const ONE_LINE: Send = { lines: lines("안녕하세요", 1, 70), scroll: 0, row: rowOf(1, 70), readyAt: FRAME };
const THREE_TYPED: Send = { lines: lines("하나\n둘\n셋", 3, 40), scroll: 0, row: rowOf(3, 40), readyAt: FRAME };
const MIXED = "긴 한글 문장이 입력창 폭을 넘어가서 저절로 줄이 바뀌어요\n둘째 줄";
// The bubble is as tall and as wide as the composer's lines, and may still break them elsewhere.
const MIXED_SAME_SIZE: Send = { lines: lines(MIXED, 3, 250), scroll: 0, row: rowOf(3, 250), readyAt: FRAME };
const MIXED_REWRAPPED: Send = { lines: lines(MIXED, 3, 250), scroll: 0, row: rowOf(2, 300), readyAt: FRAME };
const EIGHT_TYPED: Send = {
  lines: lines("1\n2\n3\n4\n5\n6\n7\n8", 8, 20),
  scroll: 3 * LINE,
  row: rowOf(8, 20),
  readyAt: FRAME,
};
const EIGHT_WRAPPED: Send = {
  lines: lines("여덟 줄이 되도록 길게 이어 쓴 한글 문장".repeat(6), 8, 255),
  scroll: 3 * LINE,
  row: rowOf(7, 300),
  readyAt: FRAME,
};

describe("the words a sent ghost shows", () => {
  it.each([
    ["one line", ONE_LINE],
    ["three typed lines", THREE_TYPED],
    ["eight typed lines, scrolled in the composer", EIGHT_TYPED],
  ] as const)("crossfades %s in place, once", (_name, send) => {
    const flown = fly(send);
    expect(flown.frames.some((frame) => frame.words.wrap === WRAP_SAME)).toBe(true);
    expect(flown.frames.every((frame) => frame.words.wrap !== WRAP_DIFFERS)).toBe(true);
    expectOneCopy(flown, true);
    expect(swapFrames(flown)).toHaveLength(1);
    expectBaselines(flown, send);
  });

  it.each([
    ["wrapped and typed breaks in a bubble of the same size", MIXED_SAME_SIZE],
    ["wrapped and typed breaks the bubble wraps again", MIXED_REWRAPPED],
    ["eight wrapped lines, scrolled in the composer", EIGHT_WRAPPED],
  ] as const)("replaces %s in one frame, as soon as the bubble's are ready", (_name, send) => {
    const flown = fly(send);
    expect(flown.frames.at(-1)?.words.wrap).toBe(WRAP_DIFFERS);
    expectOneCopy(flown, false);
    const swaps = swapFrames(flown);
    expect(swaps).toHaveLength(1);
    expect(swaps[0]?.p).toBeGreaterThanOrEqual(SEND_SWAP_PROGRESS);
    expect(Math.abs(swaps[0]?.widthLeft ?? Number.NaN)).toBeLessThanOrEqual(SEND_SWAP_WIDTH);
    expect(swaps[0]?.p).toBeLessThan(0.5);
    expect(swaps[0]?.landed).toBe(false);
    expectBaselines(flown, send);
  });

  it("keeps the composer's visible lines when the text is scrolled", () => {
    const flown = fly(EIGHT_WRAPPED);
    // Lines four to eight are the ones in the composer. The ghost opens upwards to show the first three.
    expect(flown.origin).toEqual({ x: 44, y: 694, width: 334, height: 5 * LINE + 24 });
    expect(lineTop(flown.origin, sendWordsShift(EIGHT_WRAPPED.scroll, 0), 3)).toBe(FIELD.y + TEXT_TOP);
    expect(sendWordsShift(EIGHT_WRAPPED.scroll, 1)).toBeCloseTo(0, 6);
    // The shift only ever closes, so no line steps back towards the composer.
    for (const [n, frame] of flown.frames.entries())
      expect(Math.abs(frame.shift)).toBeLessThanOrEqual(Math.abs(flown.frames[n - 1]?.shift ?? EIGHT_WRAPPED.scroll));
  });

  it("keeps three sends in a row apart", () => {
    let book: FlightBook = NO_FLIGHTS;
    const sends = [ONE_LINE, MIXED_REWRAPPED, THREE_TYPED].map((send, n) => {
      const opened = openFlight(book, `outbox:${n}`, "agent:s:a", SLOTS);
      book = opened.book;
      return { flight: opened.flight, flown: fly(send) };
    });
    expect(sends.map((send) => send.flight?.slot)).toEqual([0, 1, 2]);
    expect(sends.map((send) => send.flight?.serial)).toEqual([1, 2, 3]);
    for (const send of sends) {
      expect(swapFrames(send.flown)).toHaveLength(1);
      expectOneCopy(send.flown, true);
    }
    // A flight that swapped leaves the next one its own start.
    expect(SEND_WORDS).toEqual({ wrap: 0, swapped: false, fade: 0 });
    expect(fly(ONE_LINE).frames[0]?.composer).toBe(1);
  });

  it("stays the composer's lines until landing when the row's lines are never ready", () => {
    const flown = fly({ ...MIXED_REWRAPPED, readyAt: null });
    expect(swapFrames(flown)).toHaveLength(0);
    expect(flown.frames.every((frame) => frame.composer === 1 && frame.bubble === 0)).toBe(true);
    // The landing is what shows the row.
    expect(flown.frames.at(-1)?.landed).toBe(true);
  });

  it("swaps once the row's lines are ready, when that is late", () => {
    const early = swapFrames(fly(MIXED_REWRAPPED))[0];
    const flown = fly({ ...MIXED_REWRAPPED, readyAt: (early?.ms ?? 0) + 4.5 * FRAME });
    const swaps = swapFrames(flown);
    expect(swaps).toHaveLength(1);
    expect(swaps[0]?.ms).toBeCloseTo((early?.ms ?? 0) + 5 * FRAME, 6);
    expectOneCopy(flown, false);
  });

  it.each([
    [0, 200, true],
    [0.1, -40, true],
    [0.8, 2.1, true],
    [1, 0, true],
  ] as const)("at progress %f with %fpt of width left, swapped is %s", (progress, widthLeft, swapped) => {
    const composer = composerWrap(MIXED_REWRAPPED.lines);
    const frame = { row: MIXED_REWRAPPED.row, ready: true, fade: FRAME / SHARPEN_MS, progress, widthLeft };
    expect(sendWordsStep(SEND_WORDS, composer, frame).swapped).toBe(swapped);
    expect(sendWordsStep(SEND_WORDS, composer, { ...frame, ready: false }).swapped).toBe(false);
    expect(sendWordsStep(SEND_WORDS, composer, { ...frame, row: null }).swapped).toBe(false);
  });

  it("never goes back to the composer's lines when the row is measured again", () => {
    const composer = composerWrap(MIXED_REWRAPPED.lines);
    const frame = { row: MIXED_REWRAPPED.row, ready: true, fade: FRAME / SHARPEN_MS, progress: 0.9, widthLeft: 1 };
    const swapped = sendWordsStep(SEND_WORDS, composer, frame);
    expect(swapped.swapped).toBe(true);
    // The row grows, so the width left jumps and the flight is short of the threshold again.
    for (const next of [
      { ...frame, progress: 0.5, widthLeft: 40 },
      { ...frame, row: rowOf(3, 250), widthLeft: 40 },
      { ...frame, row: null },
      { ...frame, ready: false },
    ]) {
      const after = sendWordsStep(swapped, composer, next);
      expect(after).toBe(swapped);
      expect([composerWordsOpacity(after), bubbleWordsOpacity(after)]).toEqual([0, 1]);
    }
  });

  it("does not take a row for the same once it measured different", () => {
    const composer = composerWrap(THREE_TYPED.lines);
    const frame = { row: rowOf(4, 30), ready: true, fade: FRAME / SHARPEN_MS, progress: 0.1, widthLeft: 200 };
    const differs = sendWordsStep(SEND_WORDS, composer, frame);
    expect(differs.wrap).toBe(WRAP_DIFFERS);
    const again = sendWordsStep(differs, composer, { ...frame, row: THREE_TYPED.row });
    expect(again.wrap).toBe(WRAP_DIFFERS);
    // The row is measured and ready, so the bubble's own lines show from here.
    expect([composerWordsOpacity(again), bubbleWordsOpacity(again)]).toEqual([0, 1]);
  });

  it("ends a crossfade at once when the row turns out to differ", () => {
    const composer = composerWrap(THREE_TYPED.lines);
    const frame = { row: THREE_TYPED.row, ready: true, fade: FRAME / SHARPEN_MS, progress: 0.1, widthLeft: 200 };
    const fading = sendWordsStep(sendWordsStep(SEND_WORDS, composer, frame), composer, frame);
    expect(fading.swapped).toBe(false);
    expect(bubbleWordsOpacity(fading)).toBeGreaterThan(0);
    const cut = sendWordsStep(fading, composer, { ...frame, row: rowOf(4, 30) });
    expect([composerWordsOpacity(cut), bubbleWordsOpacity(cut)]).toEqual([0, 1]);
  });
});

function open(book: FlightBook, id: string, room: string) {
  const opened = openFlight(book, id, room, SLOTS);
  if (!opened.flight) throw new Error("no slot");
  return { book: opened.book, flight: opened.flight };
}

// The list's move queue with frames run by hand.
function frames() {
  const runs = new Map<number, () => void>();
  let next = 0;
  const queue = createMotionQueue(
    (run) => {
      next += 1;
      runs.set(next, run);
      return next;
    },
    (id) => {
      runs.delete(id);
    },
  );
  return {
    queue,
    run() {
      const due = [...runs.values()];
      runs.clear();
      for (const run of due) run();
    },
  };
}

const SEND_PUSH: MotionRequest = { owner: "send", push: true };

describe("a touch while a send is in flight", () => {
  it.each([
    ["early", 2 * FRAME, SEND_PUSH],
    ["midway", 200, SEND_PUSH],
    ["just before landing", 480, null],
  ] as const)("hands the words to the row on a touch %s", (_name, at, moving) => {
    const flown = fly(MIXED_REWRAPPED);
    expect(flown.frames.at(-1)?.ms).toBeGreaterThan(at);
    const sent = open(NO_FLIGHTS, "outbox:a", "agent:s:a");
    let revealed: string[] = [];
    // Until the touch the ghost alone shows the words.
    expect([sendRowHidden(revealed, sent.flight.id), sendGhostHidden(revealed, sent.flight.id)]).toEqual([true, false]);
    // The touch reveals this send's row. The ghost reads the same list, so it goes in that frame.
    revealed = revealedWith(
      revealed,
      sent.book.open.map((flight) => flight.id),
      MAX_REVEALED,
    );
    expect([sendRowHidden(revealed, sent.flight.id), sendGhostHidden(revealed, sent.flight.id)]).toEqual([false, true]);
    const closed = closeFlight(sent.book, sent.flight.id, sent.flight.serial);
    expect(closed.open).toEqual([]);
    // The flight's own timer and landing come to nothing afterwards.
    expect(closeFlight(closed, sent.flight.id, sent.flight.serial)).toBe(closed);
    expect(revealedWith(revealed, [sent.flight.id], MAX_REVEALED)).toBe(revealed);

    // A tap takes up the push it held, or looks again for the end when the push was already over.
    const tap = frames();
    tap.queue.pause(moving);
    expect(tapResume(tap.queue.resume(), true, false, true, false)).toEqual(moving ?? { owner: "resize", push: false });

    // A drag drops the push, and neither its end nor the fling after it brings the push back.
    const drag = frames();
    const applied: MotionRequest[] = [];
    drag.queue.pause(moving);
    drag.queue.request({ owner: "growth", push: false }, (request) => applied.push(request));
    drag.queue.invalidate();
    expect(tapResume(drag.queue.resume(), false, true, true, false)).toBeNull();
    drag.queue.invalidate();
    expect(tapResume(drag.queue.resume(), false, true, true, false)).toBeNull();
    drag.run();
    expect(applied).toEqual([]);
  });

  it("shows a row that is not there yet as soon as it comes", () => {
    const sent = open(NO_FLIGHTS, "outbox:a", "agent:s:a");
    const revealed = revealedWith([], [sent.flight.id], MAX_REVEALED);
    const closed = closeFlight(sent.book, sent.flight.id, sent.flight.serial);
    // The row mounts after the touch: no flight holds it back, and the list already names it.
    expect(closed.open.some((flight) => flight.id === sent.flight.id)).toBe(false);
    expect(sendRowHidden(revealed, sent.flight.id)).toBe(false);
    expect(sendRowHidden(revealed, undefined)).toBe(false);
  });

  it("leaves the list alone after a tap when it has nothing to take up", () => {
    expect(tapResume(null, false, false, true, false)).toBeNull();
    expect(tapResume(null, true, false, false, false)).toBeNull();
    // A send still waiting for its row moves the list itself.
    expect(tapResume(SEND_PUSH, true, false, true, true)).toBeNull();
    expect(tapResume(SEND_PUSH, true, true, true, false)).toBeNull();
  });

  it("keeps a second send from the first one's late callbacks", () => {
    const first = open(NO_FLIGHTS, "outbox:a", "agent:s:a");
    const second = open(first.book, "outbox:b", "agent:s:a");
    expect([first.flight.slot, second.flight.slot]).toEqual([0, 1]);
    // The first lands and a third send takes its slot.
    const landed = closeFlight(second.book, first.flight.id, first.flight.serial);
    const third = open(landed, "outbox:c", "agent:s:a");
    expect(third.flight.slot).toBe(0);
    // The first one's timer fires now.
    expect(closeFlight(third.book, first.flight.id, first.flight.serial)).toBe(third.book);
    expect(third.book.open.map((flight) => flight.id)).toEqual(["outbox:b", "outbox:c"]);
    // A send that flies again under its id is not closed by the flight it replaced.
    const again = open(third.book, "outbox:b", "agent:s:a");
    expect(again.flight.slot).toBe(1);
    expect(closeFlight(again.book, "outbox:b", second.flight.serial)).toBe(again.book);
    expect(flightOpen(again.book, "outbox:b", again.flight.serial)).toBe(true);
    expect(closeFlight(again.book, "outbox:b", again.flight.serial).open.map((flight) => flight.id)).toEqual([
      "outbox:c",
    ]);
  });

  it("flies no ghost beyond its slots and frees a slot when a flight closes", () => {
    let book: FlightBook = NO_FLIGHTS;
    for (const id of ["a", "b", "c", "d"]) book = open(book, id, "agent:s:a").book;
    expect(openFlight(book, "e", "agent:s:a", SLOTS)).toEqual({ book, flight: null });
    const freed = closeFlight(book, "b", 2);
    expect(openFlight(freed, "e", "agent:s:a", SLOTS).flight).toEqual({
      id: "e",
      slot: 1,
      serial: 5,
      room: "agent:s:a",
    });
  });

  it("hands over only the other room's flights when the room changes", () => {
    const here = open(NO_FLIGHTS, "outbox:a", "agent:s:a");
    const there = open(here.book, "outbox:b", "agent:s:b");
    const left = flightsOutside(there.book, "agent:s:b");
    expect(left.map((flight) => flight.id)).toEqual(["outbox:a"]);
    expect(flightsOutside(there.book, "agent:s:a").map((flight) => flight.id)).toEqual(["outbox:b"]);
    const revealed = revealedWith(
      [],
      left.map((flight) => flight.id),
      MAX_REVEALED,
    );
    expect([sendGhostHidden(revealed, "outbox:a"), sendGhostHidden(revealed, "outbox:b")]).toEqual([true, false]);
    expect(sendRowHidden(revealed, "outbox:b")).toBe(true);
  });

  it("reveals each row once and keeps the newest", () => {
    const shown = ["a", "b"];
    expect(revealedWith(shown, ["b"], MAX_REVEALED)).toBe(shown);
    expect(revealedWith(shown, ["b", "c"], MAX_REVEALED)).toEqual(["a", "b", "c"]);
    expect(revealedWith(shown, ["c", "d"], 3)).toEqual(["b", "c", "d"]);
  });
});
