import { describe, expect, it } from "vitest";
import { fasterProgress } from "./chat-motion-policy";

describe("fasterProgress", () => {
  it("follows the place when there is no faster rate", () => {
    expect(fasterProgress(null, 0.1, 0.4)).toBe(0.4);
  });

  it("is about 95% done near 170ms at the lab's width rate of 28", () => {
    expect(fasterProgress(28, 0.17, 0)).toBeCloseTo(0.95, 1);
  });

  it("never falls behind the place", () => {
    expect(fasterProgress(28, 0.01, 0.5)).toBe(0.5);
  });
});
