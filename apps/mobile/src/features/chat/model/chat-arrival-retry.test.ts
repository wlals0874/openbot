import { describe, expect, it } from "vitest";
import {
  ARRIVAL_MEASURE_FRAMES,
  type ArrivalPass,
  arrivalCandidates,
  arrivalStays,
  createArrivalRetry,
} from "./chat-arrival-retry";
import { createMotionQueue } from "./chat-motion-policy";

function request(first: string, readFrom: readonly string[], epoch: number, room = 1): ArrivalPass {
  return { room, first, readFrom, epoch, frames: 0, retried: false };
}

// Runs the frames of a pass as the hook does: each one either finds the first row in the list or
// asks what to do without it, and only "wait" schedules another.
function look(retry: ReturnType<typeof createArrivalRetry>, pass: ArrivalPass, has: () => boolean) {
  for (let scheduled = 1; scheduled <= 1000; scheduled += 1) {
    if (has()) return { scheduled, result: "found" };
    const next = retry.miss(pass);
    if (next !== "wait") return { scheduled, result: next };
  }
  return { scheduled: Number.POSITIVE_INFINITY, result: "wait" };
}

describe("arrival without its first row", () => {
  it("looks once more when the row shows up after the frames ran out", () => {
    const retry = createArrivalRetry();
    const pass = request("reply", ["reply"], 4);
    expect(look(retry, pass, () => false)).toEqual({ scheduled: ARRIVAL_MEASURE_FRAMES, result: "hold" });
    expect(retry.waiting()).toBe(true);
    // The list's rows change: the pass comes back for its one more look, with what it was asked.
    const again = retry.take(1, 4, true);
    expect(again).toBe(pass);
    expect(again).toMatchObject({ first: "reply", readFrom: ["reply"], frames: 0, retried: true });
    expect(look(retry, pass, () => true)).toEqual({ scheduled: 1, result: "found" });
    // A later layout finds nothing to look at again, so the list isn't moved twice.
    expect(retry.waiting()).toBe(false);
    expect(retry.take(1, 4, true)).toBeNull();
  });

  it("ends after the one more look when the row never shows up", () => {
    const retry = createArrivalRetry();
    const pass = request("reply", [], 4);
    const first = look(retry, pass, () => false);
    const again = retry.take(1, 4, true);
    expect(again).toBe(pass);
    const second = look(retry, pass, () => false);
    expect([first.result, second.result]).toEqual(["hold", "lost"]);
    expect(first.scheduled + second.scheduled).toBe(ARRIVAL_MEASURE_FRAMES + 1);
    expect(retry.waiting()).toBe(false);
    expect(retry.take(1, 4, true)).toBeNull();
  });

  it("drops the held pass when the person drags before the look", () => {
    const queue = createMotionQueue(
      () => 1,
      () => {},
    );
    const retry = createArrivalRetry();
    const pass = request("reply", ["reply"], queue.generation());
    expect(look(retry, pass, () => false).result).toBe("hold");
    // A drag, a send and the latest button all invalidate the queue, which moves its generation on.
    queue.invalidate();
    expect(retry.take(1, queue.generation(), false)).toBeNull();
    // The drag ends near the end and the list follows again: the pass doesn't come back.
    expect(retry.take(1, pass.epoch, true)).toBeNull();
    expect(retry.waiting()).toBe(false);
  });

  it("drops the held pass when the list stopped following, the room changed or it was let go", () => {
    for (const take of [
      (retry: ReturnType<typeof createArrivalRetry>) => retry.take(1, 4, false),
      (retry: ReturnType<typeof createArrivalRetry>) => retry.take(2, 4, true),
      (retry: ReturnType<typeof createArrivalRetry>) => {
        retry.drop();
        return retry.take(1, 4, true);
      },
    ]) {
      const retry = createArrivalRetry();
      expect(look(retry, request("reply", [], 4), () => false).result).toBe("hold");
      expect(take(retry)).toBeNull();
      expect(retry.take(1, 4, true)).toBeNull();
    }
  });

  it("lets the next arrival take over a held one, so replies that come together move the list once", () => {
    const retry = createArrivalRetry();
    expect(look(retry, request("first", ["line", "first"], 4), () => false).result).toBe("hold");
    // The next reply arrives before the list changed. Its pass starts from the held candidates.
    const held = retry.take(1, 4, true);
    const next = request("second", arrivalCandidates(held?.readFrom ?? [], ["first", "second"]), 4);
    expect(next.readFrom).toEqual(["line", "first", "second"]);
    // The layout that follows has no held pass left to run beside it.
    expect(retry.take(1, 4, true)).toBeNull();
    // The new pass has its own frames and its own one more look, and no more than that.
    expect(look(retry, next, () => false)).toEqual({ scheduled: ARRIVAL_MEASURE_FRAMES, result: "hold" });
    expect(retry.take(1, 4, true)).toBe(next);
    expect(look(retry, next, () => false)).toEqual({ scheduled: 1, result: "lost" });
  });

  it("does not go to an estimated end on the second look", () => {
    const pass = request("reply", [], 4);
    expect(arrivalStays(pass, null, false)).toBe(false);
    const again = { ...pass, retried: true };
    expect(arrivalStays(again, null, false)).toBe(true);
    expect(arrivalStays(again, null, true)).toBe(false);
    expect(arrivalStays(again, 500, false)).toBe(false);
  });
});
