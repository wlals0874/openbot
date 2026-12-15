import { describe, expect, it } from "vitest";
import {
  ARRIVAL_FOLLOW_OVERFLOW,
  arrivalAllowance,
  arrivalDelay,
  arrivalDestination,
  arrivalStop,
  END_SLACK,
  endDistance,
  endNotice,
  endNoticeStands,
  heldStopAgain,
  latestButtonShown,
  latestButtonVisible,
  readingCandidates,
  stopHidesEnd,
  stopHolds,
} from "./chat-arrival-policy";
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
    const place = { messageId: "sample", offset: 153, savedAt: 0, lastMessageId: null };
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
    const gate = createComposerSendGate(true);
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

describe("first line stop", () => {
  it("follows a measured arrival that runs past the room by up to a third of it", () => {
    expect(arrivalAllowance(772)).toBeCloseTo(772 / 3);
    expect(arrivalAllowance(200)).toBe(ARRIVAL_FOLLOW_OVERFLOW);
    expect(arrivalAllowance(Number.NaN)).toBe(ARRIVAL_FOLLOW_OVERFLOW);
    expect(arrivalStop(1000 + 250, [1000 + 140 + 12], 140, 12, 0, arrivalAllowance(772))).toBeNull();
    expect(arrivalStop(1000 + 300, [1000 + 140 + 12], 140, 12, 0, arrivalAllowance(772))).toBe(1000);
  });

  const header = 140;
  const gap = 12;
  const viewport = 700;
  const obstruction = 90;
  // LATEST_SHOW_DISTANCE and LATEST_HIDE_DISTANCE: their module loads the animation library.
  const show = 100;
  const hide = 24;
  // A reply whose first row is laid out at 652 arrives while the list rests at 0. end is the offset
  // of the end once it is in. What comes back is where the list rests and what the screen shows.
  function arrive(end: number) {
    const stop = arrivalStop(end, [652], header, gap, 0);
    const request: MotionRequest =
      stop === null ? { owner: "arrival", push: true } : { owner: "anchor", push: true, offset: stop };
    const scroll = motionTarget(request, end, 0) ?? 0;
    const distance = endDistance(end + viewport - obstruction, viewport, scroll, obstruction);
    const stopped = stopHolds(stop !== null, false);
    const atBottom = endNoticeStands(endNotice(distance, END_SLACK, stopped), stopped);
    // An end that stands lifts the stop, and the button reads the distance the ordinary way again.
    const far = latestButtonVisible(distance, false, show, hide, stopped && !atBottom);
    return { scroll, distance, shown: latestButtonShown(false, atBottom, far) };
  }

  it.each([
    [500, 0, false],
    [501, 1, true],
    [505, 5, true],
    [548, 48, true],
    [549, 49, true],
    [601, 101, true],
  ])("rests at 500 with the end at %i, %i short of it, and shows the button: %s", (end, distance, shown) => {
    expect(arrive(end)).toEqual({ scroll: 500, distance, shown });
  });

  it("keeps the ordinary slack and thresholds for a list that isn't stopped", () => {
    expect(END_SLACK).toBe(48);
    expect([48, 49].map((distance) => endNotice(distance, END_SLACK, false))).toEqual(["end", "away"]);
    expect(endNoticeStands("end", false)).toBe(true);
    expect(endNoticeStands("away", false)).toBe(false);
    expect([100, 101].map((distance) => latestButtonVisible(distance, false, show, hide))).toEqual([false, true]);
    expect([25, 24].map((distance) => latestButtonVisible(distance, true, show, hide))).toEqual([true, false]);
    // A drag that brings the list near the end makes it follow again: the stop no longer holds.
    expect(stopHolds(true, true)).toBe(false);
    expect(stopHolds(true, false)).toBe(true);
    expect(stopHolds(false, false)).toBe(false);
    expect(latestButtonShown(true, true, false)).toBe(true);
  });

  it("does not let an end read before the stop lift it", () => {
    const early = endNotice(30, END_SLACK, false);
    expect(early).toBe("end");
    expect(endNoticeStands(early, true)).toBe(false);
    expect(endNotice(30, END_SLACK, true)).toBe("away");
    const real = endNotice(0, END_SLACK, true);
    expect(real).toBe("stopEnd");
    expect(endNoticeStands(real, true)).toBe(true);
    // The latest button lifted the stop before the notice came: the end still counts.
    expect(endNoticeStands(real, false)).toBe(true);
    expect(endNoticeStands("away", true)).toBe(false);
  });

  it("does not stop again for a reply the person left by going to the latest", () => {
    const guard = ["line", "reply"];
    expect(readingCandidates(guard, [])).toEqual(guard);
    expect(readingCandidates(guard, guard)).toEqual([]);
    // The New line goes once it is read, and the same reply keeps growing.
    expect(readingCandidates(["reply"], guard)).toEqual([]);
    expect(readingCandidates(["reply", "next"], guard)).toEqual(["next"]);
    expect(arrivalStop(900, [], header, gap, 520)).toBeNull();
    // A stop never takes the list back up to a first line it has passed or is passing.
    expect(arrivalStop(900, [652], header, gap, 505)).toBe(505);
    expect(arrivalStop(900, [652], header, gap, 548)).toBeNull();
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
        expect(motionDriver(true, true, false, send.owner, false)).toBe("touch");
        expect(motionDriver(false, true, false, send.owner, false)).toBe("keyboard");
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
    expect(motionDriver(false, false, true, "growth", false)).toBe("place");
    expect(motionDriver(false, false, true, "growth", true)).toBe("spring");
    expect(motionDriver(false, false, true, "send", false)).toBe("spring");
    expect(motionDriver(false, false, false, "growth", false)).toBe("spring");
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
    expect(motionDriver(false, true, false, held.owner, false)).toBe("keyboard");
    expect(motionDriver(false, false, false, held.owner, false)).toBe("spring");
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

describe("a stop at the very end", () => {
  it("is no stop when nothing is left below", () => {
    expect(stopHidesEnd(8146, 8147)).toBe(false);
    expect(stopHidesEnd(8100, 8147)).toBe(true);
  });
});

describe("heldStopAgain", () => {
  const header = 100;
  const gap = 12;
  it("leaves a stop whose line hasn't moved", () => {
    expect(heldStopAgain(18211, [18323], header, gap, 18600)).toBeNull();
    expect(heldStopAgain(18211, [18326], header, gap, 18600)).toBeNull();
  });
  it("follows the line when rows are measured again", () => {
    expect(heldStopAgain(18211, [18400], header, gap, 18600)).toBe(18288);
    expect(heldStopAgain(18211, [18200], header, gap, 18600)).toBe(18088);
  });
  it("takes the line placed nearest the stop and never passes the end", () => {
    expect(heldStopAgain(18211, [Number.NaN, 17000, 18350], header, gap, 18600)).toBe(18238);
    expect(heldStopAgain(18211, [18800], header, gap, 18300)).toBe(18300);
  });
});
