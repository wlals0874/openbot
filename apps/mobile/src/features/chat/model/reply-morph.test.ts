import { describe, expect, it } from "vitest";
import {
  MORPH_GROW_END,
  MORPH_GROW_START,
  MORPH_LABEL_END,
  MORPH_RISE_LAG,
  MORPH_WORDS_START,
  type MorphInsets,
  type MorphSize,
  type MorphStart,
  morphClip,
  morphClipShifts,
  morphDuration,
  morphFrame,
  morphFrom,
  morphGrowth,
  morphInsets,
  morphLabelOpacity,
  morphNarrowed,
  morphRadius,
  morphRise,
  morphShape,
  morphTextOpacity,
  morphTrail,
  morphWordsClip,
  morphWordsOpacity,
  pillMinWidth,
} from "./reply-morph";

const PILL = { x: 64, y: 511, width: 96, height: 30 };
const BUBBLE = { x: 16, y: 500, width: 280, height: 112 };

describe("reply morph", () => {
  it("fades the status words out before the surface grows", () => {
    expect(morphLabelOpacity(0)).toBe(1);
    expect(morphLabelOpacity(MORPH_LABEL_END / 2)).toBeCloseTo(0.5);
    expect(morphLabelOpacity(MORPH_LABEL_END)).toBe(0);
    expect(morphGrowth(MORPH_GROW_START)).toBe(0);
    expect(morphGrowth(0)).toBe(0);
  });

  it("grows only between its two marks and never goes back", () => {
    let before = 0;
    for (let step = 0; step <= 100; step += 1) {
      const growth = morphGrowth(step / 100);
      expect(growth).toBeGreaterThanOrEqual(before);
      before = growth;
    }
    expect(morphGrowth(MORPH_GROW_END)).toBe(1);
    expect(morphGrowth(1)).toBe(1);
  });

  it("starts on the pill and ends on the bubble exactly", () => {
    const insets = morphInsets(PILL, BUBBLE);
    expect(insets).toEqual({ left: 48, top: 11, right: 136, bottom: 71 });
    if (!insets) return;
    expect(morphFrame(insets, 0)).toEqual(insets);
    expect(morphFrame(insets, 1)).toEqual({ left: 0, top: 0, right: 0, bottom: 0 });
  });

  it("lets a pill wider than a short reply reach past it", () => {
    const insets = morphInsets(PILL, { x: 16, y: 500, width: 52, height: 46 });
    expect(insets?.right).toBe(-92);
    expect(insets?.bottom).toBe(5);
  });

  it("gives up on a pill that is not where its reply is", () => {
    expect(morphInsets({ ...PILL, y: BUBBLE.y + 200 }, BUBBLE)).toBeNull();
    expect(morphInsets({ ...PILL, x: BUBBLE.x + 300 }, BUBBLE)).toBeNull();
    expect(morphInsets({ ...PILL, width: 0 }, BUBBLE)).toBeNull();
    expect(morphInsets(PILL, { ...BUBBLE, height: 0 })).toBeNull();
  });

  it("keeps the corner at most half the height", () => {
    expect(morphRadius(14, 22, 0, 30)).toBe(14);
    expect(morphRadius(14, 22, 0, 20)).toBe(10);
    expect(morphRadius(14, 22, 1, 112)).toBe(22);
    expect(morphRadius(14, 22, 1, 30)).toBe(15);
  });

  it("shows the reply's words only once their first line is covered, and fully before the handover", () => {
    const insets = morphInsets(PILL, BUBBLE);
    if (!insets) throw new Error("no insets");
    expect(morphTextOpacity(MORPH_GROW_START, insets, 22)).toBe(0);
    expect(morphTextOpacity(0.95, insets, 22)).toBe(1);
    expect(morphTextOpacity(1, insets, 22)).toBe(1);
    // A surface that already covers the first line lets the words start as soon as the status words
    // are mostly gone, not before.
    const flush = { left: 0, top: 0, right: 100, bottom: 60 };
    expect(morphTextOpacity(MORPH_WORDS_START, flush, 22)).toBe(0);
    expect(morphTextOpacity(MORPH_WORDS_START + 0.02, flush, 22)).toBeGreaterThan(0);
    let before = 0;
    for (let step = 0; step <= 100; step += 1) {
      const opacity = morphTextOpacity(step / 100, insets, 22);
      expect(opacity).toBeGreaterThanOrEqual(before);
      before = opacity;
    }
  });

  it("only widens the status surface", () => {
    expect(pillMinWidth(0, 96)).toBe(96);
    expect(pillMinWidth(96, 80)).toBe(96);
    expect(pillMinWidth(96, 96.3)).toBe(96);
    expect(pillMinWidth(96, 120)).toBe(120);
  });

  it("waits for the surface's lower edge to clear the first line when the bubble's height is given", () => {
    // A pill flush with the bubble's corner, 30 high, in a bubble 600 high.
    const flush = { left: 0, top: 0, right: 210, bottom: 570 };
    // Large type: the first line needs 12 + 44, more than the pill's 30.
    const large = 12 + 44;
    const early = MORPH_GROW_START + MORPH_RISE_LAG + 0.005;
    expect(30 + 570 * morphRise(early)).toBeLessThan(large);
    expect(morphTextOpacity(early, flush, large, 600)).toBe(0);
    expect(morphTextOpacity(Math.max(early, MORPH_WORDS_START + 0.005), flush, 12 + 14, 600)).toBeGreaterThan(0);
    const later = MORPH_GROW_START + MORPH_RISE_LAG + 0.1;
    expect(30 + 570 * morphRise(later)).toBeGreaterThan(large);
    expect(morphTextOpacity(later, flush, large, 600)).toBeGreaterThan(0);
    expect(morphTextOpacity(0.95, flush, large, 600)).toBe(1);
  });
});

const PILL_RADIUS = 14;
const BUBBLE_RADIUS = 22;
const GROWN = MORPH_GROW_END + MORPH_RISE_LAG;
const MARKS = [0, MORPH_GROW_START, 0.3, GROWN, 0.95, 1];

// What four layers of the bubble's size, each moved by its shift inside the one before, leave to see.
function seen(shifts: { x: number; y: number }[], size: MorphSize) {
  let x = 0;
  let y = 0;
  let left = Number.NEGATIVE_INFINITY;
  let top = Number.NEGATIVE_INFINITY;
  let right = Number.POSITIVE_INFINITY;
  let bottom = Number.POSITIVE_INFINITY;
  for (const shift of shifts.slice(0, -1)) {
    x += shift.x;
    y += shift.y;
    left = Math.max(left, x);
    top = Math.max(top, y);
    right = Math.min(right, x + size.width);
    bottom = Math.min(bottom, y + size.height);
  }
  const last = shifts.at(-1) ?? { x: 0, y: 0 };
  return { left, top, right, bottom, words: { x: x + last.x, y: y + last.y } };
}

function startOf(pill: { x: number; y: number; width: number; height: number }, size: MorphSize): MorphStart {
  const from = morphFrom(pill, { x: 0, y: 0, ...size });
  if (!from) throw new Error("no start");
  return from;
}

function inside(insets: MorphInsets): MorphInsets {
  return {
    left: Math.max(0, insets.left),
    top: Math.max(0, insets.top),
    right: Math.max(0, insets.right),
    bottom: Math.max(0, insets.bottom),
  };
}

describe("reply morph words", () => {
  const replies = [
    { name: "one letter", pill: { x: 0, y: 0, width: 90, height: 30 }, size: { width: 46, height: 46 } },
    { name: "three lines", pill: { x: 0, y: 0, width: 90, height: 30 }, size: { width: 280, height: 90 } },
    { name: "longer than the screen", pill: { x: 0, y: 0, width: 90, height: 30 }, size: { width: 300, height: 2400 } },
    { name: "large type", pill: { x: 0, y: 0, width: 150, height: 52 }, size: { width: 300, height: 600 } },
    {
      name: "a pill inside the bubble",
      pill: { x: 48, y: 11, width: 96, height: 30 },
      size: { width: 280, height: 112 },
    },
  ];

  for (const { name, pill, size } of replies) {
    it(`shows the words of ${name} only where the surface is, and never moves them`, () => {
      const start = startOf(pill, size);
      for (const progress of MARKS) {
        const shape = morphShape(start, size, progress, PILL_RADIUS, BUBBLE_RADIUS);
        const clip = morphWordsClip(start, size, progress, PILL_RADIUS, BUBBLE_RADIUS);
        const view = seen(morphClipShifts(clip), size);
        // The words stay where the bubble laid them out, whatever the clip does.
        expect(view.words.x).toBeCloseTo(0, 9);
        expect(view.words.y).toBeCloseTo(0, 9);
        if (progress >= 0.95) {
          // The handover: nothing of the bubble is held back.
          expect(clip).toEqual({ left: 0, top: 0, right: 0, bottom: 0, radius: 0 });
          expect(view.left).toBeCloseTo(0, 9);
          expect(view.top).toBeCloseTo(0, 9);
          expect(view.right).toBeCloseTo(size.width, 9);
          expect(view.bottom).toBeCloseTo(size.height, 9);
          continue;
        }
        // The clip is the surface, as far as it lies in the bubble, with the surface's corner.
        const frame = inside(shape);
        expect(clip.radius).toBe(shape.radius);
        expect(view.left).toBeCloseTo(frame.left, 9);
        expect(view.top).toBeCloseTo(frame.top, 9);
        expect(view.right).toBeCloseTo(size.width - frame.right, 9);
        expect(view.bottom).toBeCloseTo(size.height - frame.bottom, 9);
      }
      // Grown, the surface is the bubble and its clip is the bubble's own.
      expect(morphWordsClip(start, size, GROWN, PILL_RADIUS, BUBBLE_RADIUS)).toEqual({
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
        radius: Math.min(BUBBLE_RADIUS, size.height / 2),
      });
    });
  }

  it("holds back the lower words of a tall reply until the surface reaches them", () => {
    const size = { width: 300, height: 600 };
    const start = startOf({ x: 0, y: 0, width: 90, height: 30 }, size);
    const clip = morphWordsClip(start, size, 0.3, PILL_RADIUS, BUBBLE_RADIUS);
    const view = seen(morphClipShifts(clip), size);
    expect(view.bottom - view.top).toBeCloseTo(65.96, 2);
    expect(view.right - view.left).toBeCloseTo(148.06, 2);
    expect((view.right - view.left - 90) / 210).toBeGreaterThan((view.bottom - view.top - 30) / 570);
    expect(morphWordsOpacity(start, size, 0.3, 34)).toBeGreaterThan(0.05);
    // Before it grows the surface is the pill, and the words are not shown at all.
    const pill = seen(morphClipShifts(morphWordsClip(start, size, MORPH_GROW_START, PILL_RADIUS, BUBBLE_RADIUS)), size);
    expect(pill.bottom - pill.top).toBe(30);
    expect(pill.right - pill.left).toBe(90);
    expect(morphWordsOpacity(start, size, MORPH_GROW_START, 34)).toBe(0);
  });

  it("follows a reply that gets more words on the way, without starting over", () => {
    const first = { width: 200, height: 68 };
    const start = startOf({ x: 0, y: 0, width: 90, height: 30 }, first);
    const grown = { width: 300, height: 400 };
    // The pill keeps its size where it stands: the new room is all to its far edges.
    const still = morphShape(start, grown, MORPH_GROW_START, PILL_RADIUS, BUBBLE_RADIUS);
    expect(grown.width - still.left - still.right).toBe(90);
    expect(grown.height - still.top - still.bottom).toBe(30);
    for (const progress of MARKS) {
      const shape = morphShape(start, grown, progress, PILL_RADIUS, BUBBLE_RADIUS);
      const view = seen(morphClipShifts(morphWordsClip(start, grown, progress, PILL_RADIUS, BUBBLE_RADIUS)), grown);
      expect(view.words).toEqual({ x: expect.closeTo(0, 9), y: expect.closeTo(0, 9) });
      if (progress >= 0.95) continue;
      expect(view.bottom).toBeCloseTo(grown.height - shape.bottom, 9);
      expect(view.right).toBeCloseTo(grown.width - shape.right, 9);
    }
    // The same progress gives a surface at least as far along as before the words came: no restart.
    const before = morphShape(start, first, 0.3, PILL_RADIUS, BUBBLE_RADIUS);
    const after = morphShape(start, grown, 0.3, PILL_RADIUS, BUBBLE_RADIUS);
    expect(grown.height - after.bottom).toBeGreaterThan(first.height - before.bottom);
    expect(morphWordsOpacity(start, grown, 0.5, 34)).toBeGreaterThan(0);
    expect(morphShape(start, grown, 1, PILL_RADIUS, BUBBLE_RADIUS)).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      radius: BUBBLE_RADIUS,
    });
  });

  it("lets a pill that reaches past a short reply clip nothing on that side", () => {
    const size = { width: 46, height: 46 };
    const start = startOf({ x: 0, y: 0, width: 90, height: 30 }, size);
    expect(start.right).toBe(-44);
    const clip = morphWordsClip(start, size, 0, PILL_RADIUS, BUBBLE_RADIUS);
    expect(clip.right).toBe(0);
    expect(clip.bottom).toBe(16);
  });

  it("puts the clip's edges on whole pixels and still leaves the words in place", () => {
    const size = { width: 300, height: 600 };
    const start = startOf({ x: 0, y: 0, width: 90, height: 30 }, size);
    for (const progress of [0.23, 0.3, 0.41, 0.55]) {
      const shape = morphShape(start, size, progress, PILL_RADIUS, BUBBLE_RADIUS);
      const clip = morphClip(shape, 3);
      for (const side of ["left", "top", "right", "bottom"] as const) {
        expect(Math.abs(clip[side] - shape[side])).toBeLessThanOrEqual(1 / 6 + 1e-9);
        expect(clip[side] * 3).toBeCloseTo(Math.round(clip[side] * 3), 9);
      }
      const view = seen(morphClipShifts(clip), size);
      expect(view.words.x).toBeCloseTo(0, 9);
      expect(view.words.y).toBeCloseTo(0, 9);
    }
  });

  it("only fades the real reply in when its pill can't be placed", () => {
    const bubble = { x: 16, y: 500, width: 280, height: 112 };
    expect(morphFrom(null, bubble)).toBeNull();
    expect(morphFrom(PILL, null)).toBeNull();
    expect(morphFrom({ ...PILL, y: bubble.y + 200 }, bubble)).toBeNull();
    expect(morphDuration(null, 260, 150)).toBe(150);
    expect(morphDuration(morphFrom(PILL, bubble), 260, 150)).toBe(260);
    const size = { width: 280, height: 112 };
    for (const progress of MARKS) {
      // No clip at all, and the words as visible as the fade is far.
      const clip = morphWordsClip(null, size, progress, PILL_RADIUS, BUBBLE_RADIUS);
      expect(clip).toEqual({ left: 0, top: 0, right: 0, bottom: 0, radius: 0 });
      expect(seen(morphClipShifts(clip), size)).toMatchObject({ left: 0, top: 0, right: 280, bottom: 112 });
      expect(morphWordsOpacity(null, size, progress, 34)).toBe(progress);
    }
  });

  it("keeps the words to a surface that trails a growing bubble, and lets go once it catches up", () => {
    const box = { width: 300, height: 140 };
    const trail = morphTrail(box, { width: 260, height: 112 });
    expect(trail).toEqual({ right: 40, bottom: 28 });
    expect(morphTrail(box, { width: 320, height: 160 })).toEqual({ right: 0, bottom: 0 });
    expect(morphTrail(box, null)).toEqual({ right: 0, bottom: 0 });
    const clip = morphWordsClip(null, box, 1, PILL_RADIUS, BUBBLE_RADIUS, 0, trail);
    expect(clip).toEqual({ left: 0, top: 0, right: 40, bottom: 28, radius: BUBBLE_RADIUS });
    const view = seen(morphClipShifts(clip), box);
    expect(view).toMatchObject({ left: 0, top: 0, right: 260, bottom: 112 });
    expect(view.words).toEqual({ x: expect.closeTo(0, 9), y: expect.closeTo(0, 9) });
    const start = startOf({ x: 0, y: 0, width: 90, height: 30 }, box);
    const during = morphWordsClip(start, box, 0.3, PILL_RADIUS, BUBBLE_RADIUS, 0, trail);
    const plain = morphWordsClip(start, box, 0.3, PILL_RADIUS, BUBBLE_RADIUS);
    expect(during.right).toBeCloseTo(plain.right + 40, 9);
    expect(during.bottom).toBeCloseTo(plain.bottom + 28, 9);
    expect(morphWordsClip(null, box, 1, PILL_RADIUS, BUBBLE_RADIUS, 0, morphTrail(box, box))).toEqual({
      left: 0,
      top: 0,
      right: 0,
      bottom: 0,
      radius: 0,
    });
  });

  it("widens the surface before it follows down, on the chat's ease-in-out curve", () => {
    expect(morphRise(MORPH_GROW_START + MORPH_RISE_LAG)).toBeCloseTo(0, 9);
    expect(morphGrowth(MORPH_GROW_START + MORPH_RISE_LAG)).toBeGreaterThan(0);
    expect(morphRise(GROWN)).toBe(1);
    const half = MORPH_GROW_START + (MORPH_GROW_END - MORPH_GROW_START) / 2;
    expect(morphGrowth(half)).toBeGreaterThan(0.4);
    expect(morphGrowth(half)).toBeLessThan(0.85);
    const insets = { left: 40, top: 20, right: 100, bottom: 60 };
    const frame = morphFrame(insets, 0.5, 0.25);
    expect(frame).toEqual({ left: 20, top: 15, right: 50, bottom: 45 });
  });
});

describe("reply morph close-in", () => {
  it("draws the pill in from its far edge only, then grows from there", () => {
    const start = { left: 0, top: 0, right: 10, bottom: 4, width: 130, height: 48 };
    expect(morphNarrowed(start, 56, 0)).toEqual(start);
    expect(morphNarrowed(start, 56, 0.5)).toEqual({ ...start, right: 38 });
    expect(morphNarrowed(start, 56, 2)).toEqual({ ...start, right: 66 });
    const closed = morphNarrowed(start, 56, 1);
    const size = { width: 130, height: 48 };
    expect(130 - closed.right - closed.left).toBe(64);
    expect(morphShape(closed, size, GROWN, PILL_RADIUS, BUBBLE_RADIUS).right).toBeCloseTo(0, 9);
  });
});
