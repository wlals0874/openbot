import type { AttachmentSummary } from "@openbot/contracts/ipc";
import { sourceText } from "@openbot/i18n/source";
import type { RemoteFileUpload } from "@openbot/team-client/remote-peer";
import type { ChatMessage } from "./chat-messages";
import type { ImageDimensions } from "./image-dimensions";

const UNEXPLAINED_HOST_REFUSALS = new Set([
  sourceText("error.team.requestFailed"),
  sourceText("error.remote.serverRequestFailed"),
]);

function mayBeGoneDraft(error: unknown): boolean {
  return error instanceof Error && UNEXPLAINED_HOST_REFUSALS.has(error.message);
}

export class ChatUploadCancelledError extends Error {
  constructor() {
    super("Attachment upload cancelled.");
  }
}

export async function uploadChatAttachments<T extends RemoteFileUpload, R = string>(
  files: T[],
  actions: {
    upload: (file: T, onProgress: (fraction: number) => void) => Promise<{ id: string }>;
    discard: (id: string) => Promise<void>;
    send: (ids: string[]) => Promise<R>;
    cancelled?: () => boolean;
    progress?: (completed: number) => void;
    fileProgress?: (fraction: number) => void;
    uploaded?: readonly string[];
    keepUploaded?: (ids: readonly string[]) => void;
  },
): Promise<R> {
  const reused = actions.uploaded?.slice(0, files.length) ?? [];
  const ids = [...reused];
  let sending = false;
  try {
    actions.progress?.(ids.length);
    for (const file of files.slice(ids.length)) {
      if (actions.cancelled?.()) throw new ChatUploadCancelledError();
      actions.fileProgress?.(0);
      ids.push((await actions.upload(file, (fraction) => actions.fileProgress?.(fraction))).id);
      actions.progress?.(ids.length);
    }
    if (actions.cancelled?.()) throw new ChatUploadCancelledError();
    sending = true;
    return await actions.send(ids);
  } catch (error) {
    const cancelled = error instanceof ChatUploadCancelledError || actions.cancelled?.() === true;
    if (!sending && !cancelled && actions.keepUploaded) {
      actions.keepUploaded(ids);
      throw error;
    }
    await Promise.allSettled(ids.map(actions.discard));
    if (actions.cancelled?.()) throw new ChatUploadCancelledError();
    if (sending && reused.length && mayBeGoneDraft(error))
      return uploadChatAttachments(files, { ...actions, uploaded: [] });
    throw error;
  }
}

export function retainConfirmedAttachments(
  messages: ChatMessage[],
  receiptId: string,
  files: (RemoteFileUpload & { uri?: string })[],
  retain: (id: string, file: RemoteFileUpload & { localUri?: string }) => void,
): boolean {
  const message = messages.find((candidate) => candidate.id === receiptId);
  if (!message || message.kind !== "message") return false;
  for (const [index, attachment] of (message.attachments ?? []).entries()) {
    const file = files[index];
    if (file && !file.file)
      retain(attachment.id, { name: file.name, mimeType: file.mimeType, base64: file.base64, localUri: file.uri });
  }
  return true;
}

// A sent photo or video comes back from the host under another id, in the order it was sent.
export function confirmedAttachments<Send extends { messageId: string | null; files: readonly unknown[] }>(
  messages: readonly ChatMessage[],
  sends: readonly Send[],
): { attachment: AttachmentSummary; send: Send; file: Send["files"][number] }[] {
  const byId = new Map(messages.map((message) => [message.id, message]));
  return sends.flatMap((send) => {
    const message = send.messageId === null ? undefined : byId.get(send.messageId);
    if (message?.kind !== "message") return [];
    return (message.attachments ?? []).flatMap((attachment, index) => {
      const file = send.files[index];
      return file === undefined ? [] : [{ attachment, send, file }];
    });
  });
}

// The size the composer read goes with the host's copy, so its frame keeps the shape it had while sending
// instead of growing from an unknown one once the host's copy loads.
export function confirmedAttachmentDimensions(
  messages: readonly ChatMessage[],
  sends: readonly { messageId: string | null; files: readonly { dimensions?: ImageDimensions }[] }[],
): [string, ImageDimensions][] {
  return confirmedAttachments(messages, sends).flatMap(({ attachment, file }): [string, ImageDimensions][] =>
    file.dimensions ? [[attachment.id, file.dimensions]] : [],
  );
}
