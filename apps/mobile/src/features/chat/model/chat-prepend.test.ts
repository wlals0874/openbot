import { describe, expect, it } from "vitest";
import { PREPEND_SLACK, prependAnswer, rowsPutAbove } from "./chat-prepend";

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
