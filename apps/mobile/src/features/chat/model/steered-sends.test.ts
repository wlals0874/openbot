import { describe, expect, it } from "vitest";
import { sendSteers, waitsInQueueCard } from "./steered-sends";

describe("steered sends", () => {
  const busy = { steersBusySend: true, activeTurnId: "turn-1", waitingAhead: 0, replies: 0 };

  it("sends straight into the list while the host steers a running turn", () => {
    expect(sendSteers(busy)).toBe(true);
  });

  it("keeps the queue card when the host queues, the turn is over, or others wait ahead", () => {
    expect(sendSteers({ ...busy, steersBusySend: false })).toBe(false);
    expect(sendSteers({ ...busy, activeTurnId: null })).toBe(false);
    expect(sendSteers({ ...busy, waitingAhead: 1 })).toBe(false);
    expect(sendSteers({ ...busy, replies: 1 })).toBe(false);
  });

  it("leaves a steered delivery out of the card unless the host could not steer it", () => {
    const steered = new Set(["message-1"]);
    expect(waitsInQueueCard({ id: "message-1" }, steered)).toBe(false);
    expect(waitsInQueueCard({ id: "message-1", steerFallback: "steer-failed" }, steered)).toBe(true);
    expect(waitsInQueueCard({ id: "message-2" }, steered)).toBe(true);
  });
});
