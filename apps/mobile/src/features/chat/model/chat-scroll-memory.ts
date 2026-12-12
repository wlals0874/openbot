export interface ChatPlace {
  messageId: string;
  offset: number;
}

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
