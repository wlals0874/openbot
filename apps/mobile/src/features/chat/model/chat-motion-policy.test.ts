import { describe, expect, it } from "vitest";
import { arrivalStop, latestButtonVisible } from "./chat-arrival-policy";
import { createMotionQueue, type MotionRequest, motionTarget } from "./chat-motion-policy";

const HEADER = 140;
const GAP = 12;
const ROOM = 600;

// Replies arrive at the end of a list that follows it. Each step adds height below the first reply
// and the list moves the way the hook does: to the end, or to the stop, where it stays.
function settle(first: number, steps: readonly number[], start: number) {
  let scroll = start;
  let height = 0;
  for (const step of steps) {
    height += step;
    const end = first + height - ROOM;
    const stop = arrivalStop(end, [first], HEADER, GAP, scroll);
    if (stop !== null) return { scroll: stop, stopped: true };
    scroll = Math.max(scroll, end);
  }
  return { scroll, stopped: false };
}

describe("reading stop", () => {
  it.each([
    [-2, null],
    [-1, 500],
    [0, 500],
    [1, 500],
    [2, 500],
  ] as const)("protects a first line %ipt from the top reference", (delta, stop) => {
    expect(arrivalStop(2000, [500 + HEADER + delta], HEADER, GAP, 500)).toBe(stop);
  });

  it("stops with the first line a gap under the header and never moves back", () => {
    expect(arrivalStop(2000, [900], HEADER, GAP, 500)).toBe(900 - HEADER - GAP);
    expect(arrivalStop(900 - HEADER - GAP, [900], HEADER, GAP, 500)).toBeNull();
    expect(arrivalStop(900 - HEADER - GAP + 1, [900], HEADER, GAP, 500)).toBe(900 - HEADER - GAP);
    expect(arrivalStop(2000, [900], HEADER, GAP, 755)).toBe(755);
    expect(arrivalStop(2000, [145], HEADER, GAP, 0)).toBe(0);
  });

  it("reads from the first candidate still in view", () => {
    expect(arrivalStop(2000, [300, 900], HEADER, GAP, 500)).toBe(900 - HEADER - GAP);
    expect(arrivalStop(2000, [700, 900], HEADER, GAP, 500)).toBe(700 - HEADER - GAP);
    expect(arrivalStop(2000, [300, 400], HEADER, GAP, 500)).toBeNull();
    expect(arrivalStop(2000, [], HEADER, GAP, 500)).toBeNull();
  });

  it("stops at the same place for four replies at once and one by one", () => {
    const first = 1000;
    const start = first - ROOM;
    const together = settle(first, [800], start);
    const apart = settle(first, [200, 200, 200, 200], start);
    expect(together).toEqual({ scroll: first - HEADER - GAP, stopped: true });
    expect(apart).toEqual(together);
  });

  it("stops a single reply at its first line while only its body grows", () => {
    const first = 1000;
    const grown = settle(
      first,
      Array.from({ length: 40 }, () => 22),
      first - ROOM,
    );
    expect(grown).toEqual({ scroll: first - HEADER - GAP, stopped: true });
    expect(settle(first, [22, 22, 22], first - ROOM).stopped).toBe(false);
  });

  it("returns no stop for numbers that can't be a position", () => {
    expect(arrivalStop(Number.NaN, [900], HEADER, GAP, 500)).toBeNull();
    expect(arrivalStop(2000, [900], HEADER, GAP, Number.NaN)).toBeNull();
    expect(arrivalStop(2000, [900], Number.POSITIVE_INFINITY, GAP, 500)).toBeNull();
    expect(arrivalStop(2000, [Number.NaN, Number.POSITIVE_INFINITY], HEADER, GAP, 500)).toBeNull();
    expect(arrivalStop(2000, [Number.NaN, 900], HEADER, GAP, 500)).toBe(900 - HEADER - GAP);
    // Rows without a size count as taller than the room: the stop is still a finite offset.
    expect(arrivalStop(Number.POSITIVE_INFINITY, [900], HEADER, GAP, 500)).toBe(900 - HEADER - GAP);
    expect(motionTarget({ owner: "anchor", push: true, offset: Number.NaN }, 1100, 600)).toBeNull();
    expect(motionTarget({ owner: "anchor", push: true, offset: 800 }, 1100, Number.POSITIVE_INFINITY)).toBeNull();
  });

  it("writes nothing for a stop the person scrolled away from", () => {
    const frames: (() => void)[] = [];
    const queue = createMotionQueue(
      (run) => frames.push(run),
      () => {},
    );
    const applied: MotionRequest[] = [];
    const epoch = queue.generation();
    queue.request({ owner: "anchor", push: true, offset: 748 }, (request) => applied.push(request));
    queue.invalidate();
    for (const run of frames) run();
    expect(applied).toEqual([]);
    expect(queue.generation()).not.toBe(epoch);
  });
});

describe("latest button", () => {
  const visible = (distance: number, shown: boolean, stopped = false) =>
    latestButtonVisible(distance, shown, 100, 24, stopped);

  it("shows past 100pt and hides inside 24pt", () => {
    expect(visible(100, false)).toBe(false);
    expect(visible(101, false)).toBe(true);
    expect(visible(25, true)).toBe(true);
    expect(visible(24, true)).toBe(false);
  });

  it("stays while a stopped list has anything below, however near", () => {
    expect(visible(5, false, true)).toBe(true);
    expect(visible(60, false, true)).toBe(true);
    expect(visible(0, true, true)).toBe(false);
  });
});
