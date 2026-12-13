import { describe, expect, it } from "vitest";
import {
  CHAT_PLACE_KEEP_MS,
  type ChatPlace,
  chatOpening,
  lastChatMessageId,
  placeIsCurrent,
  placeIsFresh,
  placeVerdict,
} from "./chat-scroll-memory";

const left: ChatPlace = { messageId: "m4", offset: 160, savedAt: 1_000_000, lastMessageId: "m9" };
const soon = left.savedAt + 30_000;

describe("reopening a chat at the place it was left", () => {
  it("returns to a recent place when nothing was added below it", () => {
    expect(chatOpening({ place: left, now: soon, lastMessageId: "m9" })).toEqual({
      messageId: "m4",
      loaded: false,
      unread: false,
      offset: 160,
      lastMessageId: "m9",
    });
  });

  it("opens at the end once the place is older than the keep time", () => {
    expect(chatOpening({ place: left, now: left.savedAt + CHAT_PLACE_KEEP_MS, lastMessageId: "m9" })).not.toBeNull();
    expect(chatOpening({ place: left, now: left.savedAt + CHAT_PLACE_KEEP_MS + 1, lastMessageId: "m9" })).toBeNull();
    expect(chatOpening({ place: left, now: left.savedAt + 70 * 60_000, lastMessageId: "m9" })).toBeNull();
  });

  it("opens at the end when the clock went back", () => {
    expect(placeIsFresh(left, left.savedAt - 1)).toBe(false);
  });

  it("opens at the end when a message arrived since the place was kept", () => {
    expect(chatOpening({ place: left, now: soon, lastMessageId: "m10" })).toBeNull();
    expect(chatOpening({ place: left, now: soon, lastMessageId: null })).toBeNull();
  });

  it("puts the first unread message before a kept place", () => {
    expect(chatOpening({ firstUnreadMessageId: "m10", place: left, now: soon, lastMessageId: "m10" })).toEqual({
      messageId: "m10",
      loaded: false,
      unread: true,
    });
  });

  it("puts a message asked for before everything else", () => {
    expect(
      chatOpening({ focusMessageId: "m2", firstUnreadMessageId: "m10", place: left, now: soon, lastMessageId: "m10" }),
    ).toEqual({ messageId: "m2", loaded: false, unread: false });
  });

  it("opens at the end with nothing kept", () => {
    expect(chatOpening({ now: soon, lastMessageId: "m9" })).toBeNull();
  });
});

describe("why a kept place is used or dropped", () => {
  it("names each reason", () => {
    expect(placeVerdict(undefined, soon, "m9")).toBe("none");
    expect(placeVerdict(left, soon, "m9")).toBe("keep");
    expect(placeVerdict(left, left.savedAt + CHAT_PLACE_KEEP_MS + 1, "m9")).toBe("stale");
    expect(placeVerdict(left, left.savedAt - 1, "m9")).toBe("clock");
    expect(placeVerdict(left, soon, "m10")).toBe("newer");
  });

  it("calls a place both old and outrun stale", () => {
    expect(placeVerdict(left, left.savedAt + 70 * 60_000, "m10")).toBe("stale");
  });
});

describe("a kept place waiting to be placed", () => {
  const opening = chatOpening({ place: left, now: soon, lastMessageId: "m9" });

  it("stays while the last message is the same", () => {
    expect(placeIsCurrent(opening, "m9")).toBe(true);
  });

  it("is dropped when a message lands before it is placed", () => {
    expect(placeIsCurrent(opening, "m10")).toBe(false);
  });

  it("does not touch other openings", () => {
    expect(placeIsCurrent(null, "m10")).toBe(true);
    expect(placeIsCurrent({ messageId: "m10", loaded: false, unread: true }, "m11")).toBe(true);
  });
});

describe("the last message of a chat", () => {
  it("skips rows that are not messages", () => {
    expect(
      lastChatMessageId([
        { id: "m1", kind: "message" },
        { id: "m2", kind: "message" },
        { id: "q", kind: "question" },
        { id: "c", kind: "compaction" },
      ]),
    ).toBe("m2");
  });

  it("is null for a chat without messages", () => {
    expect(lastChatMessageId([{ id: "q", kind: "question" }])).toBeNull();
    expect(lastChatMessageId([])).toBeNull();
  });
});
