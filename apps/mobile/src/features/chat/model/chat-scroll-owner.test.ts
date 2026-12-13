import { describe, expect, it } from "vitest";
import { libraryFollowsEnd, liftFreeze, motionDriver } from "./chat-motion-policy";

const rest = { moving: false, pushing: false, sendHold: false, keyboardRide: false, insetHold: false };

describe("one writer of the list offset", () => {
  it("lets the library follow the end only while the list is still hidden", () => {
    expect(libraryFollowsEnd(true, false)).toBe(true);
    expect(libraryFollowsEnd(true, true)).toBe(false);
    expect(libraryFollowsEnd(false, false)).toBe(false);
  });

  it("places at the end itself while it follows and nothing of ours moves", () => {
    for (const owner of ["resize", "growth", "arrival"] as const) {
      expect(motionDriver(false, false, true, owner, false)).toBe("place");
      expect(motionDriver(false, false, true, owner, true)).toBe("spring");
    }
    for (const owner of ["send", "latest", "anchor"] as const)
      expect(motionDriver(false, false, true, owner, false)).toBe("spring");
  });

  it("never springs under a finger or a moving keyboard", () => {
    expect(motionDriver(true, false, true, "send", true)).toBe("touch");
    expect(motionDriver(false, true, true, "growth", false)).toBe("keyboard");
  });

  it("freezes the library's keyboard and composer shift while one of our moves owns the list", () => {
    expect(liftFreeze(rest)).toBe(false);
    expect(liftFreeze({ ...rest, moving: true })).toBe(false);
    expect(liftFreeze({ ...rest, moving: true, pushing: true })).toBe(true);
    expect(liftFreeze({ ...rest, sendHold: true })).toBe(true);
    expect(liftFreeze({ ...rest, keyboardRide: true })).toBe(true);
    expect(liftFreeze({ ...rest, insetHold: true })).toBe(true);
  });
});
