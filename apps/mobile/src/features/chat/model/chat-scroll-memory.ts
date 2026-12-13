export interface ChatPlace {
  messageId: string;
  offset: number;
  savedAt: number;
  lastMessageId: string | null;
}

export interface ChatOpening {
  messageId: string;
  loaded: boolean;
  unread: boolean;
  offset?: number;
  lastMessageId?: string | null;
}

export const CHAT_PLACE_KEEP_MS = 5 * 60_000;

const places = new Map<string, ChatPlace>();

export function chatPlaceKey(serverId: string, agentId: string): string {
  return JSON.stringify([serverId, agentId]);
}

export function chatPlace(key: string): ChatPlace | undefined {
  return places.get(key);
}

export function rememberChatPlace(key: string, place: ChatPlace | null): void {
  if (place) places.set(key, place);
  else places.delete(key);
}

export function lastChatMessageId(messages: readonly { id: string; kind: string }[]): string | null {
  return messages.findLast((message) => message.kind === "message")?.id ?? null;
}

export function placeIsFresh(place: ChatPlace, now: number): boolean {
  return now >= place.savedAt && now - place.savedAt <= CHAT_PLACE_KEEP_MS;
}

export type PlaceVerdict = "none" | "keep" | "stale" | "clock" | "newer";

export function placeVerdict(place: ChatPlace | undefined, now: number, lastMessageId: string | null): PlaceVerdict {
  if (!place) return "none";
  if (now < place.savedAt) return "clock";
  if (!placeIsFresh(place, now)) return "stale";
  return place.lastMessageId === lastMessageId ? "keep" : "newer";
}

export function placeIsCurrent(opening: ChatOpening | null, lastMessageId: string | null): boolean {
  return opening?.offset === undefined || opening.lastMessageId === lastMessageId;
}

export function chatOpening({
  focusMessageId,
  firstUnreadMessageId,
  place,
  now,
  lastMessageId,
}: {
  focusMessageId?: string | null;
  firstUnreadMessageId?: string | null;
  place?: ChatPlace;
  now: number;
  lastMessageId: string | null;
}): ChatOpening | null {
  if (focusMessageId) return { messageId: focusMessageId, loaded: false, unread: false };
  if (firstUnreadMessageId) return { messageId: firstUnreadMessageId, loaded: false, unread: true };
  if (!place || placeVerdict(place, now, lastMessageId) !== "keep") return null;
  return {
    messageId: place.messageId,
    loaded: false,
    unread: false,
    offset: place.offset,
    lastMessageId: place.lastMessageId,
  };
}
