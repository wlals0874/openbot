import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { File } from "expo-file-system";
import { diag } from "@/shared/lib/diag-log";
import { noteChatMediaWritten } from "../model/chat-media-folder";
import { carryPoster } from "../model/video-posters";
import { keepingMediaFile, mediaFile } from "./use-media-file";

const kept = new Set<string>();

// A sent video comes back from the host under another id. The phone still has the file it sent, so the
// host's copy plays from it, with the frame it showed while sending, instead of downloading it again.
export function keepSentVideo(serverId: string, attachment: AttachmentSummary, draftId: string, uri: string | null) {
  if (kept.has(attachment.id) || !uri?.startsWith("file://")) return;
  kept.add(attachment.id);
  carryPoster(`${serverId}:${draftId}`, `${serverId}:${attachment.id}`);
  const started = Date.now();
  const keep = async () => {
    const target = mediaFile(serverId, attachment);
    if (target.exists && target.size === attachment.size) return;
    const source = new File(uri);
    if (!source.exists || source.size !== attachment.size) {
      diag("media.keepSent", { id: attachment.id.slice(-8), kept: false, reason: "size" });
      return;
    }
    target.parentDirectory.create({ intermediates: true, idempotent: true });
    if (target.exists) target.delete();
    await source.copy(target);
    noteChatMediaWritten(attachment.size);
    diag("media.keepSent", { id: attachment.id.slice(-8), kept: true, ms: Date.now() - started });
  };
  keepingMediaFile(
    attachment.id,
    keep().catch((error: unknown) => {
      diag("media.keepSent", {
        id: attachment.id.slice(-8),
        kept: false,
        reason: error instanceof Error ? error.message.slice(0, 80) : "unknown",
      });
    }),
  );
}
