import { describe, expect, it } from "vitest";
import {
  addRemeasure,
  createRowSizeMemory,
  keptRowSize,
  NO_REMEASURE,
  rememberRowSize,
  restoreRowSizes,
  rowSizeScope,
  saveRowSizes,
} from "./row-size-memory";

const GUESS = 73;

// A list's content height with each row at its known height, or where it starts before its measure.
function contentHeight(ids: string[], start: (id: string) => number | undefined) {
  return ids.reduce((sum, id) => sum + (start(id) ?? GUESS), 0);
}

describe("row size memory", () => {
  const heights = new Map([
    ["a", 46],
    ["b", 312],
    ["c", 88],
    ["d", 1240],
  ]);
  const ids = [...heights.keys()];

  it("opens a conversation again with no jump from rows measured last time", () => {
    const memory = createRowSizeMemory();
    const scope = rowSizeScope("chat", 390, 1);
    for (const [id, size] of heights) rememberRowSize(memory, scope, id, size);
    // Reopened, the rows above the screen start where they were measured, so their measure moves nothing.
    const before = contentHeight(ids, (id) => keptRowSize(memory, scope, id));
    const after = contentHeight(ids, (id) => heights.get(id));
    expect(after - before).toBe(0);
    // With the flat guess the same measure would move the reading position this far.
    expect(after - contentHeight(ids, () => undefined)).toBe(1394);
  });

  it("keeps a height across a replacement of the data with the same rows", () => {
    const memory = createRowSizeMemory();
    const scope = rowSizeScope("chat", 390, 1);
    rememberRowSize(memory, scope, "b", 312);
    const replaced = [{ id: "b" }, { id: "e" }];
    expect(replaced.map((row) => keptRowSize(memory, scope, row.id))).toEqual([312, undefined]);
  });

  it("starts over for another width or type size", () => {
    const memory = createRowSizeMemory();
    rememberRowSize(memory, rowSizeScope("chat", 390, 1), "b", 312);
    expect(keptRowSize(memory, rowSizeScope("chat", 844, 1), "b")).toBeUndefined();
    expect(keptRowSize(memory, rowSizeScope("chat", 390, 1.3), "b")).toBeUndefined();
    expect(keptRowSize(memory, rowSizeScope("other", 390, 1), "b")).toBeUndefined();
  });

  it("lets go of the conversation used longest ago", () => {
    const memory = createRowSizeMemory();
    for (let index = 0; index < 9; index += 1) rememberRowSize(memory, rowSizeScope(`c${index}`, 390, 1), "a", 46);
    expect(keptRowSize(memory, rowSizeScope("c0", 390, 1), "a")).toBeUndefined();
    expect(keptRowSize(memory, rowSizeScope("c8", 390, 1), "a")).toBe(46);
    expect(memory.size).toBe(8);
  });

  it("sums remeasures without any row content", () => {
    let summary = NO_REMEASURE;
    summary = addRemeasure(summary, 73, 46);
    summary = addRemeasure(summary, 312, 312.2);
    summary = addRemeasure(summary, 73, 1240);
    expect(summary).toEqual({ count: 2, maxDelta: 1167 });
    expect(Object.keys(summary).sort()).toEqual(["count", "maxDelta"]);
  });
});

describe("row sizes kept across launches", () => {
  it("opens with no jump after a launch from what the last launch measured", () => {
    const before = createRowSizeMemory();
    const scope = rowSizeScope("chat", 390, 1);
    rememberRowSize(before, scope, "a", 46);
    rememberRowSize(before, scope, "b", 695);
    const after = createRowSizeMemory();
    restoreRowSizes(after, JSON.parse(JSON.stringify(saveRowSizes(before))));
    expect(keptRowSize(after, scope, "a")).toBe(46);
    expect(keptRowSize(after, scope, "b")).toBe(695);
  });

  it("writes only the newest rows of each scope, and the newest scope stays newest", () => {
    const memory = createRowSizeMemory();
    for (let i = 0; i < 5; i++) rememberRowSize(memory, "old", `r${i}`, 50 + i);
    rememberRowSize(memory, "new", "x", 80);
    const saved = saveRowSizes(memory, 2);
    expect(saved.scopes).toEqual([
      [
        "old",
        [
          ["r3", 53],
          ["r4", 54],
        ],
      ],
      ["new", [["x", 80]]],
    ]);
  });

  it("skips a file that is not in the saved shape", () => {
    const memory = createRowSizeMemory();
    restoreRowSizes(memory, {
      v: 1,
      scopes: [
        [
          "s",
          [
            ["a", "tall"],
            ["b", 70],
          ],
        ],
        "junk",
      ],
    });
    restoreRowSizes(memory, { v: 2, scopes: [["s", [["c", 90]]]] });
    restoreRowSizes(memory, null);
    expect(keptRowSize(memory, "s", "a")).toBeUndefined();
    expect(keptRowSize(memory, "s", "b")).toBe(70);
    expect(keptRowSize(memory, "s", "c")).toBeUndefined();
  });
});
