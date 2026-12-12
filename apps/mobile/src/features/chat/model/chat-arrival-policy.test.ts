import { describe, expect, it } from "vitest";
import { arrivalDelay, arrivalDestination, latestButtonVisible } from "./chat-arrival-policy";
import { chatContentIsVisible } from "./chat-layout";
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
