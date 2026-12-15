import { describe, expect, it } from "vitest";
import { sendSteers, waitsInQueueCard } from "./steered-sends";

describe("steered sends", () => {
  it("sends straight into the list while the host steers, as the desktop does", () => {
    expect(sendSteers({ steersBusySend: true })).toBe(true);
  });

  it("keeps the queue card when the host queues", () => {
    expect(sendSteers({ steersBusySend: false })).toBe(false);
  });

  it("leaves a steered delivery out of the card unless the host could not steer it", () => {
    const steered = new Set(["message-1"]);
    expect(waitsInQueueCard({ id: "message-1" }, steered)).toBe(false);
    expect(waitsInQueueCard({ id: "message-1", steerFallback: "steer-failed" }, steered)).toBe(true);
    expect(waitsInQueueCard({ id: "message-2" }, steered)).toBe(true);
  });
});
