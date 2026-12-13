import { describe, expect, it } from "vitest";
import { arrivalDelay, arrivalDestination, latestButtonVisible } from "./chat-arrival-policy";
import { chatContentIsVisible } from "./chat-layout";
import {
  createMotionQueue,
  keyboardRideOffset,
  type MotionRequest,
  mergeMotion,
  motionDriver,
  motionTarget,
} from "./chat-motion-policy";
import { chatPlace, chatPlaceKey, rememberChatPlace } from "./chat-scroll-memory";
import { composerField, composerFieldParts, syncComposerField, typedComposerField } from "./composer-field";
import { createComposerSendGate } from "./composer-send";

describe("chat motion", () => {
  it.each([
    [1, [0]],
    [2, [0, 0]],
    [3, [0, 45, 90]],
    [5, [0, 45, 90, 135, 180]],
    [6, [0, 0, 0, 0, 0, 0]],
  ] as const)("releases %i rows", (count, delays) => {
    expect(Array.from({ length: count }, (_, i) => arrivalDelay(i, count))).toEqual(delays);
  });
  it("keeps the first unread row under the header for a tall burst", () => {
    expect(arrivalDestination(1300, 950, 140)).toBe(810);
    expect(arrivalDestination(750, 950, 140)).toBe(750);
    expect(arrivalDestination(350, 30, 140)).toBe(0);
  });
  it("does not flash during small reversals", () => {
    let visible = false;
    expect(
      [0, 100, 101, 95, 25, 24, 26, 99, 102].map((d) => {
        visible = latestButtonVisible(d, visible, 100, 24);
        return visible;
      }),
    ).toEqual([false, false, true, true, true, false, false, false, true]);
  });
  it("keeps reading positions separate for rooms and servers", () => {
    const key = chatPlaceKey("one", "a");
    const place = { messageId: "sample", offset: 153 };
    rememberChatPlace(key, place);
    expect(chatPlace(chatPlaceKey("two", "a"))).toBeUndefined();
    expect(chatPlace(chatPlaceKey("one", "b"))).toBeUndefined();
    expect(chatPlace(key)).toEqual(place);
    rememberChatPlace(key, null);
    expect(chatPlace(key)).toBeUndefined();
  });
  it("waits for the composer and the keyboard to clear the last line", () => {
    expect(chatContentIsVisible(1200, 800, 480, 80)).toBe(true);
    expect(chatContentIsVisible(1200, 800, 480, 220)).toBe(false);
  });
  it("accepts the first syllable after a focus handoff", () => {
    const gate = createComposerSendGate();
    gate.focus();
    expect(gate.submit(true)).toBe(true);
    expect(gate.ignoresFieldText()).toBe(true);
    expect(gate.endEditing()).toBe(true);
    gate.focus();
    expect(gate.ignoresFieldText()).toBe(false);
    const field = typedComposerField(composerField("", "", false), "한");
    expect(syncComposerField(field, "한", "", false).typed).toBe("한");
    expect(composerFieldParts(syncComposerField(field, "", "", false))).toEqual(["", ""]);
  });
});

describe("chat motion arbitration", () => {
  const send = { owner: "send", push: true } as const;
  const growth = { owner: "growth", push: false } as const;
  const resize = { owner: "resize", push: false } as const;

  it("coalesces layout updates and gives the keyboard and touch precedence in any order", () => {
    for (const first of [send, growth, resize]) {
      const rest = [send, growth, resize].filter((item) => item !== first);
      for (const order of [rest, [...rest].reverse()]) {
        const frames: (() => void)[] = [];
        const queue = createMotionQueue(
          (run) => frames.push(run),
          () => {},
        );
        const applied: MotionRequest[] = [];
        for (const item of [first, ...order]) queue.request(item, (request) => applied.push(request));
        expect(frames).toHaveLength(1);
        frames[0]?.();
        expect(applied).toEqual([send]);
        expect(motionDriver(true, true, false, send.owner)).toBe("touch");
        expect(motionDriver(false, true, false, send.owner)).toBe("keyboard");
      }
    }
  });

  it("holds arrivals across a tap and restores the reading position exactly once", () => {
    const frames: (() => void)[] = [];
    const queue = createMotionQueue(
      (run) => frames.push(run),
      () => {},
    );
    const applied: MotionRequest[] = [];
    const apply = (item: MotionRequest) => applied.push(item);
    queue.request(growth, apply);
    queue.pause(null);
    frames.shift()?.();
    const anchor = { owner: "anchor", push: true, offset: 460 } as const;
    queue.request(anchor, apply);
    queue.request(resize, apply);
    expect(applied).toEqual([]);
    const held = queue.resume();
    if (held) queue.request(held, apply);
    frames.shift()?.();
    expect(applied).toEqual([anchor]);
    expect(queue.resume()).toBeNull();
  });

  it("drops held requests when a tap turns into a drag or the room changes", () => {
    const queue = createMotionQueue(
      () => 1,
      () => {},
    );
    queue.pause(send);
    queue.request(growth, () => {});
    queue.invalidate();
    expect(queue.resume()).toBeNull();
  });

  it("drops cancelled frames even if delivered after a new send", () => {
    const frames: (() => void)[] = [];
    const queue = createMotionQueue(
      (run) => frames.push(run),
      () => {},
    );
    const epochs: number[] = [];
    const apply = (_request: MotionRequest, epoch: number) => epochs.push(epoch);
    queue.request(growth, apply);
    queue.invalidate();
    queue.request(send, apply);
    for (const run of frames) run();
    expect(epochs).toEqual([1]);
  });

  it("keeps a reading stop ahead of layout and lets an explicit latest request replace it", () => {
    const anchor = { owner: "anchor", push: true, offset: 800 } as const;
    const latest = { owner: "latest", push: true } as const;
    expect(mergeMotion(growth, anchor)).toEqual(anchor);
    expect(mergeMotion(anchor, resize)).toEqual(anchor);
    expect(mergeMotion(anchor, latest)).toEqual(latest);
    expect(motionTarget(anchor, 1100, 600)).toBe(800);
    expect(motionTarget(anchor, 1100, 850)).toBe(850);
    expect(motionTarget(send, Number.NaN, 600)).toBeNull();
    expect(motionDriver(false, false, true, "growth")).toBe("native");
    expect(motionDriver(false, false, false, "growth")).toBe("spring");
  });

  it("rides partial keyboard changes from the actual offset and ignores a repeated height", () => {
    const start = { offset: 200, obstruction: 100, target: 300 };
    expect(keyboardRideOffset(start, 100, 900, true)).toBe(200);
    expect(keyboardRideOffset(start, 200, 900, true)).toBe(550);
    expect(keyboardRideOffset(start, 300, 900, true)).toBe(900);
    expect(keyboardRideOffset(start, 200, 900, false)).toBe(300);
    expect(keyboardRideOffset({ ...start, target: 100 }, 100, 900, true)).toBeNull();
    expect(keyboardRideOffset({ offset: 550, obstruction: 200, target: 0 }, 100, 250, true)).toBe(400);
  });
});

describe("keyboard handoff", () => {
  it("keeps the push through deferred resizes until the keyboard rests", () => {
    const held = mergeMotion({ owner: "send", push: true }, { owner: "resize", push: false });
    expect(held).toEqual({ owner: "send", push: true });
    expect(motionDriver(false, true, false, held.owner)).toBe("keyboard");
    expect(motionDriver(false, false, false, held.owner)).toBe("spring");
    expect(motionTarget(held, 730, 200)).toBe(730);
  });
  it("keeps the latest reading anchor instead of snapping to a stale end", () => {
    const previous = { owner: "anchor", offset: 600, push: true } as const;
    const updated = { owner: "anchor", offset: 640, push: true } as const;
    const held = mergeMotion(mergeMotion(previous, updated), { owner: "growth", push: false });
    expect(motionTarget(held, 1800, 230)).toBe(640);
    expect(motionTarget(held, 1800, 720)).toBe(720);
  });
  it("ignores invalid measurements and clamps keyboard progress at both ends", () => {
    const from = { offset: 400, obstruction: 50, target: 250 };
    expect(keyboardRideOffset(from, 40, 900, true)).toBe(400);
    expect(keyboardRideOffset(from, 270, 900, true)).toBe(900);
    expect(keyboardRideOffset({ ...from, target: Number.NaN }, 100, 900, true)).toBeNull();
    expect(keyboardRideOffset(from, Number.NaN, 900, true)).toBeNull();
    expect(motionTarget({ owner: "resize", push: false }, -30, 120)).toBe(0);
  });
});
