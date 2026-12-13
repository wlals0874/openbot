import { describe, expect, it } from "vitest";
import { insetOwned } from "./chat-inset-policy";

type Frame = { moving: boolean; insetMoving: boolean; inset: number };

// Each frame gives the last answer back, the way the hook keeps it in a shared value.
function replay(frames: readonly Frame[], target: number) {
  let owned = false;
  return frames.map((frame) => {
    owned = insetOwned(owned, { ...frame, target, userOwns: false });
    return owned;
  });
}

describe("composer room and a move of ours", () => {
  it("leaves the list to the scroll view while no move of ours runs", () => {
    expect(insetOwned(false, { moving: false, insetMoving: true, inset: 120, target: 136, userOwns: false })).toBe(
      false,
    );
    expect(insetOwned(false, { moving: false, insetMoving: true, inset: 120, target: 110, userOwns: false })).toBe(
      false,
    );
    expect(insetOwned(false, { moving: false, insetMoving: false, inset: 110, target: 110, userOwns: false })).toBe(
      false,
    );
  });

  it("owns the list while a move of ours runs and the room changes", () => {
    expect(insetOwned(false, { moving: true, insetMoving: true, inset: 120, target: 136, userOwns: false })).toBe(true);
    expect(insetOwned(false, { moving: true, insetMoving: true, inset: 120, target: 110, userOwns: false })).toBe(true);
    expect(insetOwned(true, { moving: true, insetMoving: true, inset: 120, target: 110, userOwns: false })).toBe(true);
  });

  it("does not own the list for a move that meets no change of the room", () => {
    expect(insetOwned(false, { moving: true, insetMoving: false, inset: 110, target: 110, userOwns: false })).toBe(
      false,
    );
    expect(insetOwned(true, { moving: true, insetMoving: false, inset: 110, target: 110, userOwns: false })).toBe(
      false,
    );
  });

  it("keeps the list after the move while the room still shrinks", () => {
    expect(insetOwned(true, { moving: false, insetMoving: true, inset: 118, target: 110, userOwns: false })).toBe(true);
    expect(insetOwned(true, { moving: false, insetMoving: false, inset: 110, target: 110, userOwns: false })).toBe(
      false,
    );
  });

  it("gives the list back after the move while the room still grows", () => {
    expect(insetOwned(true, { moving: false, insetMoving: true, inset: 131, target: 136, userOwns: false })).toBe(
      false,
    );
  });

  // 14:47:15 in the phone log: the composer shrank during a follow move, and the offset
  // alternated between the spring target and a value that ended 44pt short.
  it("holds a follow move's end until a shrinking room rests", () => {
    const frames: Frame[] = [
      { moving: false, insetMoving: true, inset: 150 },
      { moving: true, insetMoving: true, inset: 121 },
      { moving: true, insetMoving: true, inset: 119 },
      { moving: false, insetMoving: true, inset: 118 },
      { moving: false, insetMoving: true, inset: 111 },
      { moving: false, insetMoving: false, inset: 110 },
    ];
    expect(replay(frames, 110)).toEqual([false, true, true, true, true, false]);
  });

  // 14:52:47 in the phone log: after the two 150pt jumps, the composer grew during a follow move.
  it("owns a growing room for the move only, then the scroll view follows the rest", () => {
    const frames: Frame[] = [
      { moving: false, insetMoving: true, inset: 115 },
      { moving: true, insetMoving: true, inset: 123 },
      { moving: true, insetMoving: true, inset: 131 },
      { moving: false, insetMoving: true, inset: 135 },
      { moving: false, insetMoving: false, inset: 136 },
    ];
    expect(replay(frames, 136)).toEqual([false, true, true, false, false]);
  });

  it("gives the list back immediately when the person interrupts an active move", () => {
    expect(insetOwned(true, { moving: true, insetMoving: true, inset: 118, target: 110, userOwns: true })).toBe(false);
  });

  it("gives the list back on touch while the inset finishes shrinking", () => {
    expect(insetOwned(true, { moving: false, insetMoving: true, inset: 118, target: 110, userOwns: true })).toBe(false);
  });

  it("takes the list again when a new move starts in the same change", () => {
    const frames: Frame[] = [
      { moving: true, insetMoving: true, inset: 115 },
      { moving: false, insetMoving: true, inset: 125 },
      { moving: true, insetMoving: true, inset: 130 },
    ];
    expect(replay(frames, 136)).toEqual([true, false, true]);
  });
});
