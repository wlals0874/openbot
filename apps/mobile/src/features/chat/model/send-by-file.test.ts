import { MOBILE_ATTACHMENT_BYTES } from "@openbot/team-client/remote-peer";
import { describe, expect, it } from "vitest";
import { sendsByFile } from "./send-by-file";

describe("sendsByFile", () => {
  it("sends every video and any large file from its file", () => {
    expect(sendsByFile({ mimeType: "video/quicktime", size: 1 })).toBe(true);
    expect(sendsByFile({ mimeType: "image/jpeg", size: MOBILE_ATTACHMENT_BYTES + 1 })).toBe(true);
  });

  it("keeps a small photo or document in memory", () => {
    expect(sendsByFile({ mimeType: "image/jpeg", size: MOBILE_ATTACHMENT_BYTES })).toBe(false);
    expect(sendsByFile({ mimeType: "application/pdf", size: 1 })).toBe(false);
  });
});
