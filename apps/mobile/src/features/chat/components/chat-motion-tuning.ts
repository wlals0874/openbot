import { createContext } from "react";
import { CHAT_MOTION } from "../model/chat-motion-tokens";

// Values the chat motion lab can change to try a variant on the real parts. The chat provides only
// the duet's set, when the duet is turned on for it from the lab (the duetChat motion preference).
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

// The duet, as the lab's "all duet" plays it: the send ghost closes its width first, a reply grows out
// of its pill in 520ms, the waiting row is the dot pill, and a reply's words are simply there. At
// 200ms the pill's growth took about 120ms on the phone and read as a bubble popping in, and at
// 420ms a short reply still read as a quick swap.
export const CHAT_MOTION_DUET: ChatMotionTuning = {
  ghostWidthOmega: 28,
  replyMorphMs: 520,
  duetWaiting: true,
  textReveal: false,
};

export const ChatMotionTuningContext = createContext<ChatMotionTuning>(CHAT_MOTION_DEFAULTS);
