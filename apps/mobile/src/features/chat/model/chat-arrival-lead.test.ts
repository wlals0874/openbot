import { describe, expect, it } from "vitest";
import { END_SLACK, endSlack, LEAD_ROOM_SHARE, stopWithLead } from "./chat-arrival-policy";

describe("stopWithLead", () => {
  const header = 100;
  const gap = 12;
  const room = 600;
  it("lifts a stop to the lead row when it is a short way above", () => {
    expect(stopWithLead(1000, 1050, header, gap, 800, room)).toBe(938);
  });
  it("keeps the stop when the lead row is too far above", () => {
    const tooFar = 1000 + header + gap - room * LEAD_ROOM_SHARE - 1;
    expect(stopWithLead(1000, tooFar, header, gap, 800, room)).toBe(1000);
  });
  it("keeps the stop when the lead row is not above it", () => {
    expect(stopWithLead(1000, 1200, header, gap, 800, room)).toBe(1000);
  });
  it("never lifts above where the list already is", () => {
    expect(stopWithLead(1000, 1050, header, gap, 950, room)).toBe(950);
  });
  it("keeps the stop when the lead row has no place yet", () => {
    expect(stopWithLead(1000, Number.NaN, header, gap, 800, room)).toBe(1000);
  });
});

describe("endSlack", () => {
  it("gives a held list no slack", () => {
    expect(endSlack(END_SLACK, true)).toBe(0);
    expect(endSlack(END_SLACK, false)).toBe(END_SLACK);
  });
});
