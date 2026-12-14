import { createContext } from "react";
import { CHAT_MOTION } from "../model/chat-motion-tokens";

// Values the chat motion lab can change to try a variant on the real parts. The chat itself never
// provides this context, so it always runs on the defaults.
export type ChatMotionTuning = {
  // The rate a send ghost closes its width at. Null: on the same spring as its place.
  ghostWidthOmega: number | null;
  // How long a reply takes to grow out of its waiting row.
  replyMorphMs: number;
  // The duet's waiting row and reply: a dot that opens into a status pill, then a grey pill of three
  // dots that widens into the reply before its words show. Off: the row and morph the chat has now.
  duetWaiting: boolean;
  // A reply's words fade in one by one as they stream. Off: each word is simply there.
  textReveal: boolean;
};

export const CHAT_MOTION_DEFAULTS: ChatMotionTuning = {
  ghostWidthOmega: null,
  replyMorphMs: CHAT_MOTION.replyMorph,
  duetWaiting: false,
  textReveal: true,
};

export const ChatMotionTuningContext = createContext<ChatMotionTuning>(CHAT_MOTION_DEFAULTS);
