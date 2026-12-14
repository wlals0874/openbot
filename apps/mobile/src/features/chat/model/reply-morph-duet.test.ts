import { describe, expect, it } from "vitest";
import { DUET_WORDS_FROM, duetGrowth, duetLabelOpacity, duetShape, duetWordsOpacity } from "./reply-morph";

const START = { left: 0, top: 0, right: 140, bottom: 0, width: 200, height: 44 };

describe("the duet's reply morph", () => {
  it("is mostly wide before the words show", () => {
    expect(duetGrowth(DUET_WORDS_FROM)).toBeGreaterThan(0.75);
    expect(duetGrowth(1)).toBe(1);
    expect(duetWordsOpacity(DUET_WORDS_FROM)).toBe(0);
    expect(duetWordsOpacity(1)).toBe(1);
  });

  it("fades the dots while the pill widens", () => {
    expect(duetLabelOpacity(0)).toBe(1);
    expect(duetLabelOpacity(DUET_WORDS_FROM)).toBe(0);
  });

  it("starts on the pill and ends on the bubble", () => {
    const first = duetShape(START, START, 0, 22, 22);
    expect(first.right).toBe(140);
    const last = duetShape(START, START, 1, 22, 22);
    expect(last).toEqual({ left: 0, top: 0, right: 0, bottom: 0, radius: 22 });
  });
});
