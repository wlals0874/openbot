import { describe, expect, it } from "vitest";
import { STATUS_HOLD_MS, statusWait } from "./status-pace";

describe("statusWait", () => {
  it("holds a status that just showed", () => {
    expect(statusWait(1000, 1100)).toBe(STATUS_HOLD_MS - 100);
  });

  it("lets a new status show at once after the hold", () => {
    expect(statusWait(1000, 1000 + STATUS_HOLD_MS)).toBe(0);
    expect(statusWait(1000, 5000)).toBe(0);
  });
});
