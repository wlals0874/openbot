import { describe, expect, it } from "vitest";
import {
  MORPH_GROW_END,
  MORPH_GROW_START,
  MORPH_LABEL_END,
  morphFrame,
  morphGrowth,
  morphInsets,
  morphLabelOpacity,
  morphRadius,
  morphTextOpacity,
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
    // A surface that already covers the first line lets the words start with the growth.
    const flush = { left: 0, top: 0, right: 100, bottom: 60 };
    expect(morphTextOpacity(MORPH_GROW_START + 0.1, flush, 22)).toBeGreaterThan(0);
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
});
