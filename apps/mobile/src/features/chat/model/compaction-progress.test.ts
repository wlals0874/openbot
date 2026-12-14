import { describe, expect, it } from "vitest";
import { compactionClock, compactionProgress, DEFAULT_COMPACTION_MS } from "./compaction-progress";

describe("compactionProgress", () => {
  it("starts at nothing and stays under 95%", () => {
    expect(compactionProgress(0).share).toBe(0);
    expect(compactionProgress(DEFAULT_COMPACTION_MS).share).toBeCloseTo(0.95 * (1 - Math.exp(-2.5)), 5);
    expect(compactionProgress(10 * DEFAULT_COMPACTION_MS).share).toBeLessThan(0.95);
  });

  it("shows the time spent once it runs past twice the expected time", () => {
    expect(compactionProgress(2 * 1000, 1000).slowSeconds).toBeNull();
    expect(compactionProgress(65_000, 1000).slowSeconds).toBe(65);
  });

  it("writes minutes and seconds", () => {
    expect(compactionClock(65)).toBe("1:05");
    expect(compactionClock(9)).toBe("0:09");
  });
});
