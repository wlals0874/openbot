import { createFormat, mobileTranslateFor } from "@openbot/i18n/mobile";
import { describe, expect, it } from "vitest";
import { chatDayLabels } from "./chat-day-markers";
import { type OutboxMessage, outboxChatMessage } from "./outbox";

const text = { t: mobileTranslateFor("en"), format: createFormat("en") };

function sent(createdAt: string): OutboxMessage {
  return {
    clientMessageId: "a",
    target: { kind: "agent", serverId: "s", agentId: "x" },
    text: "hi",
    replyToMessageId: null,
    files: [],
    createdAt,
    firstAttemptAt: null,
    repeatSafe: false,
    state: "waiting",
    messageId: null,
    error: null,
    returned: false,
    stopped: false,
  };
}

describe("outboxChatMessage", () => {
  it("starts a new day with its own day label before the host's copy lands", () => {
    const now = new Date(2026, 11, 15, 10, 15);
    const row = outboxChatMessage(sent(now.toISOString()), () => null);
    const earlier = { id: "m1", createdAt: new Date(2026, 11, 14, 22, 0).toISOString() };
    const labels = chatDayLabels([earlier, row], text, { now });
    expect(labels.has(row.id)).toBe(true);
  });
});
