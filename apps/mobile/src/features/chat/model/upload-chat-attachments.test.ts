import { describe, expect, it } from "vitest";
import type { ChatMessage } from "./chat-messages";
import { confirmedAttachmentDimensions } from "./upload-chat-attachments";

function sent(id: string, attachmentIds: string[]): ChatMessage {
  const message: ChatMessage = {
    kind: "message",
    id,
    author: "user",
    body: "",
    streaming: false,
    attachments: attachmentIds.map((attachmentId) => ({
      id: attachmentId,
      name: "photo.jpg",
      size: 1,
      kind: "image",
      mimeType: "image/jpeg",
      previewKind: "image",
      previewUrl: null,
    })),
  };
  return message;
}

describe("confirmedAttachmentDimensions", () => {
  it("gives each host attachment the size its sent file had, in order", () => {
    const sizes = confirmedAttachmentDimensions(
      [sent("host-1", ["a", "b"])],
      [{ messageId: "host-1", files: [{ dimensions: { width: 3, height: 4 } }, {}] }],
    );
    expect(sizes).toEqual([["a", { width: 3, height: 4 }]]);
  });

  it("waits for the host's copy", () => {
    expect(
      confirmedAttachmentDimensions([], [{ messageId: "host-1", files: [{ dimensions: { width: 3, height: 4 } }] }]),
    ).toEqual([]);
    expect(
      confirmedAttachmentDimensions(
        [sent("host-1", ["a"])],
        [{ messageId: null, files: [{ dimensions: { width: 3, height: 4 } }] }],
      ),
    ).toEqual([]);
  });
});
