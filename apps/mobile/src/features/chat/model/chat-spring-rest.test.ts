import { describe, expect, it } from "vitest";
import { springRest } from "./chat-motion-policy";

describe("spring rest", () => {
  it("keeps a short move's rest a share of its distance", () => {
    expect(springRest(80)).toBeCloseTo(0.08);
  });

  it("never snaps a long move by more than a point", () => {
    expect(springRest(4615)).toBe(1);
    expect(springRest(6427)).toBe(1);
  });
});
