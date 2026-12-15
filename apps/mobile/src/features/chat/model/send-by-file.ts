import { MOBILE_ATTACHMENT_BYTES } from "@openbot/team-client/remote-peer";

// A video goes to the host from its file, as a large file does: held in memory as text, reading and
// hashing it froze the app for seconds when it was sent.
export function sendsByFile(file: { mimeType: string; size: number }) {
  return file.size > MOBILE_ATTACHMENT_BYTES || file.mimeType.startsWith("video/");
}
