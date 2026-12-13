import { describe, expect, it } from "vitest";
import {
  ARRIVAL_FOLLOW_OVERFLOW,
  arrivalOverflow,
  arrivalReadFrom,
  arrivalStop,
  END_SLACK,
  openLanding,
  PROTECT_SINGLE_LONG_REPLY,
} from "./chat-arrival-policy";

const header = 140;
const gap = 12;

describe("a finished arrival that runs a little past its first line", () => {
  it("follows the end while the overflow is about one bubble", () => {
    expect(arrivalOverflow(560, [652], header, gap, 0)).toEqual({ limit: 500, overflow: 60 });
    expect(arrivalStop(560, [652], header, gap, 0, ARRIVAL_FOLLOW_OVERFLOW)).toBeNull();
    expect(arrivalStop(500 + ARRIVAL_FOLLOW_OVERFLOW, [652], header, gap, 0, ARRIVAL_FOLLOW_OVERFLOW)).toBeNull();
  });

  it("stops at the first line once it overflows by more", () => {
    expect(arrivalStop(501 + ARRIVAL_FOLLOW_OVERFLOW, [652], header, gap, 0, ARRIVAL_FOLLOW_OVERFLOW)).toBe(500);
    expect(arrivalStop(2400, [652], header, gap, 0, ARRIVAL_FOLLOW_OVERFLOW)).toBe(500);
  });

  it("keeps no allowance for a reply that is still growing", () => {
    expect(arrivalStop(560, [652], header, gap, 0)).toBe(500);
  });

  it("passes over a first line already under the header", () => {
    expect(arrivalOverflow(900, [600, 900], header, gap, 520)).toEqual({ limit: 748, overflow: 152 });
    expect(arrivalOverflow(900, [600], header, gap, 520)).toBeNull();
  });

  it("allows about three lines of a bubble", () => {
    expect(ARRIVAL_FOLLOW_OVERFLOW).toBe(96);
  });
});

describe("where reading may start in a batch", () => {
  it("leaves out a reply that was on screen before the batch", () => {
    expect(arrivalReadFrom(null, ["table", "after"], true)).toEqual(["table"]);
  });

  it("puts the New line first", () => {
    expect(arrivalReadFrom("line", ["table", "after"], true)).toEqual(["line", "table"]);
    expect(arrivalReadFrom("table", ["table"], true)).toEqual(["table"]);
  });

  it("starts at a lone reply only while long replies are protected", () => {
    expect(arrivalReadFrom(null, ["only"], PROTECT_SINGLE_LONG_REPLY)).toEqual(["only"]);
    expect(arrivalReadFrom(null, ["only"], false)).toEqual([]);
    expect(arrivalReadFrom(null, ["one", "two"], false)).toEqual(["one"]);
    expect(arrivalReadFrom(null, [], true)).toEqual([]);
  });
});

describe("putting an opened row right", () => {
  it("never leaves the list below the end", () => {
    expect(openLanding(6215 + 158, 6215, true, END_SLACK)).toBe(6215);
    expect(openLanding(6300, 6215, false, END_SLACK)).toBe(6215);
  });

  it("takes short unread content to the end", () => {
    expect(openLanding(6215 - 40, 6215, true, END_SLACK)).toBe(6215);
    expect(openLanding(6215 - 40, 6215, false, END_SLACK)).toBeNull();
  });

  it("leaves a row that is placed well above the end", () => {
    expect(openLanding(6057, 6215, true, END_SLACK)).toBeNull();
    expect(openLanding(6215, 6215, true, END_SLACK)).toBeNull();
    expect(openLanding(Number.NaN, 6215, true, END_SLACK)).toBeNull();
  });
});
