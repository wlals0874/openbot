import { describe, expect, it } from "vitest";
import { listReleases, touchInterrupt, touchRedraws } from "./chat-touch-policy";

describe("a touch while an open places its row", () => {
  it("a tap leaves the open alone", () => {
    expect(touchInterrupt(true, true, true)).toEqual({ navigation: false, invalidate: false, scroll: false });
  });

  it("a drag ends the open", () => {
    expect(touchInterrupt(false, true, true)).toEqual({ navigation: true, invalidate: true, scroll: true });
  });

  it("a finger that lifts keeps the list held for the open", () => {
    expect(listReleases(false, true)).toBe(false);
  });

  it("an open that ends keeps the list held for a finger still down", () => {
    expect(listReleases(true, false)).toBe(false);
  });

  it("the list is let go when the finger is up and no open places a row", () => {
    expect(listReleases(false, false)).toBe(true);
  });
});

describe("a tap on the list", () => {
  it("keeps a go to the latest messages that still loads", () => {
    expect(touchInterrupt(true, false, false).navigation).toBe(false);
    expect(touchInterrupt(true, true, false).navigation).toBe(false);
  });

  it("holds the moves and stops the list's own scroll", () => {
    expect(touchInterrupt(true, false, false)).toEqual({ navigation: false, invalidate: false, scroll: true });
  });

  it("ends the moves when the list is already held", () => {
    expect(touchInterrupt(true, true, false)).toEqual({ navigation: false, invalidate: true, scroll: true });
  });
});

describe("a drag, an open at a row or another room", () => {
  it("gives up a go to the latest messages and ends the moves", () => {
    expect(touchInterrupt(false, false, false)).toEqual({ navigation: true, invalidate: true, scroll: true });
  });
});

describe("drawing the screen for a touch", () => {
  it("draws again when follow-end changes with the touch", () => {
    expect(touchRedraws(false, true, true)).toBe(true);
    expect(touchRedraws(true, false, true)).toBe(true);
  });

  it("does not draw again for a list that doesn't follow the end", () => {
    expect(touchRedraws(false, true, false)).toBe(false);
    expect(touchRedraws(true, false, false)).toBe(false);
  });

  it("does not draw again for a touch state that didn't change", () => {
    expect(touchRedraws(true, true, true)).toBe(false);
    expect(touchRedraws(false, false, true)).toBe(false);
  });
});
