import { createContext } from "react";
import { CHAT_MOTION } from "../model/chat-motion-tokens";

// Values the chat motion lab can change to try a variant on the real parts. The chat itself never
// provides this context, so it always runs on the defaults.
export type ChatMotionTuning = {
  // The rate a send ghost closes its width at. Null: on the same spring as its place.
  ghostWidthOmega: number | null;
  // How long a reply takes to grow out of its waiting row.
  replyMorphMs: number;
};

export const CHAT_MOTION_DEFAULTS: ChatMotionTuning = { ghostWidthOmega: null, replyMorphMs: CHAT_MOTION.replyMorph };

export const ChatMotionTuningContext = createContext<ChatMotionTuning>(CHAT_MOTION_DEFAULTS);
