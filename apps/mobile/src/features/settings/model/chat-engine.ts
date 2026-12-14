import * as SecureStore from "expo-secure-store";
import { create } from "zustand";
import { writesInOrder } from "@/shared/lib/writes-in-order";

// Which chat a test build shows: the chat with the new scroll and motion steps, or the chat as it is on
// main (vanilla), kept in features/chat-vanilla. It lets a person compare the two on one phone without
// installing another build. A chat that is open keeps its engine until it is opened again.
const key = "openbot.mobile.chatEngine.v1";

const CHAT_ENGINES = ["steps", "vanilla"] as const;
export type ChatEngine = (typeof CHAT_ENGINES)[number];

export const useChatEnginePreference = create<{ engine: ChatEngine; ready: boolean }>(() => ({
  engine: "steps",
  ready: false,
}));

export async function loadChatEnginePreference(): Promise<void> {
  if (useChatEnginePreference.getState().ready) return;
  try {
    const stored = await SecureStore.getItemAsync(key);
    const engine = CHAT_ENGINES.find((candidate) => candidate === stored);
    if (engine && !useChatEnginePreference.getState().ready) useChatEnginePreference.setState({ engine });
  } finally {
    useChatEnginePreference.setState({ ready: true });
  }
}

const write = writesInOrder(key);

export function saveChatEnginePreference(engine: ChatEngine): Promise<void> {
  useChatEnginePreference.setState({ engine, ready: true });
  return write(() => engine);
}
