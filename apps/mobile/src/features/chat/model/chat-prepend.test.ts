import { describe, expect, it } from "vitest";
import {
  OLDER_WAIT_MAX_MS,
  olderLoadStep,
  olderLoadWaits,
  PREPEND_SLACK,
  prependAnswer,
  prependRefix,
  rowsPutAbove,
} from "./chat-prepend";

const rows = (...ids: string[]) => ids.map((id) => ({ id }));

describe("rows put above the list", () => {
  it("counts history that lands above a kept tail", () => {
    expect(rowsPutAbove(rows("c", "d"), rows("a", "b", "c", "d"))).toEqual({ added: 2, keptFirst: true });
  });

  it("still counts when rows also arrive at the end", () => {
    expect(rowsPutAbove(rows("c", "d"), rows("a", "b", "c", "d", "e"))).toEqual({ added: 2, keptFirst: true });
  });

  it("matches a later row when the old first one was regrouped away", () => {
    expect(rowsPutAbove(rows("group:1", "c", "d"), rows("a", "group:2", "c", "d"))).toEqual({
      added: 1,
      keptFirst: false,
    });
  });

  it("is nothing when the first row stays first", () => {
    expect(rowsPutAbove(rows("a", "b"), rows("a", "b", "c"))).toBeNull();
    expect(rowsPutAbove(rows("a", "b"), rows("a", "b"))).toBeNull();
  });

  it("is nothing for an empty list on either side", () => {
    expect(rowsPutAbove([], rows("a", "b"))).toBeNull();
    expect(rowsPutAbove(rows("a", "b"), [])).toBeNull();
  });

  it("is nothing when another conversation replaces the rows", () => {
    expect(rowsPutAbove(rows("a", "b"), rows("x", "y", "z"))).toBeNull();
  });

  it("is nothing when rows above were only taken away", () => {
    expect(rowsPutAbove(rows("a", "b", "c"), rows("b", "c"))).toBeNull();
    expect(rowsPutAbove(rows("old", "b", "c"), rows("new", "b", "c"))).toBeNull();
  });
});

describe("the list's answer to rows put above it", () => {
  it("kept the line when the offset moved by the added height", () => {
    expect(prependAnswer(7131, 7131)).toBe("kept");
    expect(prependAnswer(20, 20 + PREPEND_SLACK)).toBe("kept");
  });

  it("missed when the height grew and the offset stayed", () => {
    expect(prependAnswer(7131, 0)).toBe("missed");
    expect(prependAnswer(20, -PREPEND_SLACK)).toBe("missed");
  });

  it("allows for a finger or a move to the end on top of a large prepend", () => {
    expect(prependAnswer(3631, 3706)).toBe("kept");
    expect(prependAnswer(2076, 2076 - 60)).toBe("kept");
    expect(prependAnswer(2076, 45)).toBe("missed");
  });

  it("is partly for anything between", () => {
    expect(prependAnswer(2076, 900)).toBe("partly");
    expect(prependAnswer(150, 60)).toBe("partly");
  });

  it("has nothing to answer when the height didn't grow", () => {
    expect(prependAnswer(0, 0)).toBe("none");
    expect(prependAnswer(PREPEND_SLACK, 0)).toBe("none");
    expect(prependAnswer(-120, -120)).toBe("none");
  });
});

describe("loading older history while the list moves", () => {
  const still = { dragging: false, gliding: false, fixing: false, travel: 0 };

  it("loads at once when nothing moves", () => {
    expect(olderLoadWaits(still)).toBe(false);
  });

  it("waits while the list glides on its own", () => {
    expect(olderLoadWaits({ ...still, gliding: true })).toBe(true);
    expect(olderLoadWaits({ ...still, travel: -263 })).toBe(true);
    expect(olderLoadWaits({ ...still, travel: 0.5 })).toBe(false);
  });

  it("loads under a finger, which holds the offset itself", () => {
    expect(olderLoadWaits({ ...still, dragging: true, travel: -40 })).toBe(false);
  });

  it("waits while a missed prepend is put back, finger or not", () => {
    expect(olderLoadWaits({ ...still, fixing: true })).toBe(true);
    expect(olderLoadWaits({ ...still, fixing: true, dragging: true })).toBe(true);
  });

  it("loads after the list stood still for two frames", () => {
    expect(olderLoadStep(0, 16, false)).toBe(1);
    expect(olderLoadStep(1, 33, false)).toBe("load");
    expect(olderLoadStep(1, 33, true)).toBe(0);
  });

  it("stops waiting after the longest wait", () => {
    expect(olderLoadStep(0, OLDER_WAIT_MAX_MS - 1, true)).toBe(0);
    expect(olderLoadStep(0, OLDER_WAIT_MAX_MS, true)).toBe("load");
  });

  it("walks a scroll to the top to the end before loading", () => {
    const travel = [-263, -293, -180, -96, -41, 0, 0];
    let step: number | "load" = 0;
    const steps = travel.map((frame, index) => {
      if (step === "load") return step;
      step = olderLoadStep(step, index * 16, olderLoadWaits({ ...still, travel: frame }));
      return step;
    });
    expect(steps).toEqual([0, 0, 0, 0, 0, 1, "load"]);
  });
});

describe("putting back a missed prepend", () => {
  it("moves down by the added height once the list missed it", () => {
    expect(prependRefix(prependAnswer(6927, -50), 88, 6927, false)).toBe(7015);
    expect(prependRefix(prependAnswer(10110, 0), 1, 10110, false)).toBe(10111);
  });

  it("leaves a kept, partial or empty answer alone", () => {
    expect(prependRefix(prependAnswer(7131, 7131), 7131, 7131, false)).toBeNull();
    expect(prependRefix(prependAnswer(2076, 900), 900, 2076, false)).toBeNull();
    expect(prependRefix(prependAnswer(0, 0), 0, 0, false)).toBeNull();
  });

  it("leaves the offset to a finger on the list or a move of the motion engine", () => {
    expect(prependRefix("missed", 88, 6927, true)).toBeNull();
  });
});
