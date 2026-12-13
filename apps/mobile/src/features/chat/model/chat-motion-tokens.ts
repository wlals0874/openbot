import { Easing, FadeIn, FadeOut, Keyframe, ReduceMotion } from "react-native-reanimated";
import { CHAT_CURVE } from "./chat-motion-curves";

export { CHAT_CURVE, CHAT_MORPH } from "./chat-motion-curves";

// One set of timings for everything that moves in a chat, so sends, replies, the latest button and
// the composer share one rhythm. Curves decelerate without overshoot. The scroll view interpolates changes in content height on the UI thread.
export const CHAT_EASE_OUT = Easing.bezier(...CHAT_CURVE.easeOut);
export const CHAT_EASE_IN_OUT = Easing.bezier(...CHAT_CURVE.easeInOut);

export const CHAT_MOTION = {
  bubbleIn: 220,
  sendPush: 300,
  batch: 320,
  composerResize: 240,
  replyMorph: 340,
  replyAppear: 260,
  queueRelease: 220,
  queueGrow: 280,
  streamStep: 200,
  streamGrow: 120,
  latestIn: 180,
  latestOut: 130,
  latestPress: 90,
} as const;

// Critically damped springs: fast from the first frame, then a long settle with no overshoot. A
// retarget keeps the running velocity, so a second send continues the first push instead of
// starting over. Measured against reference apps, a send push covers 43% of its distance by 83ms,
// 78% by 167ms, 95% by 300ms and stops at about 450ms.
function criticalSpring(omega: number) {
  return {
    mass: 1,
    stiffness: omega * omega,
    damping: 2 * omega,
    overshootClamping: true,
    energyThreshold: 1e-5,
    reduceMotion: ReduceMotion.System,
  } as const;
}

export const CHAT_SPRING = {
  // The list push for a send or a reply, the sent bubble's flight, a reply's rise from the composer
  // edge and the composer shrinking after a send.
  push: criticalSpring(17.5),
  // The list following a streaming reply as it grows a line: the same curve over about 180ms.
  follow: criticalSpring(44),
} as const;

// Phases of the sent bubble: its colour fills in, and it sharpens from soft.
export const SEND_FILL_MS = 50;
export const SEND_SHARPEN_MS = 120;
// A running step's line hands over to the next step's words this fast.
export const ACTIVITY_SWAP_MS = 150;
// Replies show their words as they arrive, with no fade, glow or typing of their own: a reply
// enters only as its bubble, the same way a sent one does. The word reveal and the replay of a
// reply that arrived while away are kept behind this switch rather than removed.
export const REPLY_TEXT_REVEAL = false;
// A reply starts this far below the composer's top edge.
export const REPLY_RISE_FROM = 24;
// Until it sharpens, a new bubble is drawn this faint and this short. Native blur needs the SwiftUI
// filter path, which React Native leaves off, so opacity and height stand in for it.
export const SEND_SOFT_OPACITY = 0.5;
// With reduced motion nothing moves; rows fade in this long.
export const REDUCED_FADE_MS = 150;
export const REDUCED_FADE_IN = FadeIn.duration(REDUCED_FADE_MS).reduceMotion(ReduceMotion.Never);
// The waiting row gives way to its reply this fast: a short crossfade with the reply filling in at
// its place, rather than a cut of a frame or two.
export const WAITING_OUT_MS = 150;
export const WAITING_OUT = FadeOut.duration(WAITING_OUT_MS).reduceMotion(ReduceMotion.Never);
// When a reply shows its first word, its waiting row starts fading where it stands and the reply
// unfolds a frame later, rising from under the composer into the room the row keeps until the reply
// is measured. The row is gone within WAITING_OUT_MS.
export const WAITING_HANDOFF_MS = 1000 / 60;
export const WAITING_FADE_MS = WAITING_OUT_MS - 2000 / 60;
// The waiting row's status sits on a small surface, and its reply's bubble grows out of that surface
// (ChatBubble). Off: the reply fills in where the row stood, as before.
export const REPLY_SURFACE_MORPH = true;
export const STATUS_PILL = { paddingX: 10, paddingY: 5, radius: 14 } as const;

// Cards and panels that join the composer from above (queued messages, browser requests, notes,
// mention suggestions) rise this far as they fade in, and fade out where they stand. The list makes
// room for them with the composer's own inset spring, so nothing else moves on their account.
export const COMPOSER_CARD_RISE = 8;
export const COMPOSER_CARD_IN = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: COMPOSER_CARD_RISE }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: CHAT_EASE_OUT },
})
  .duration(CHAT_MOTION.latestIn)
  .reduceMotion(ReduceMotion.System);
export const QUEUE_RELEASE_OUT = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }] },
  100: { opacity: 0, transform: [{ translateY: -2 * COMPOSER_CARD_RISE }], easing: CHAT_EASE_OUT },
})
  .duration(CHAT_MOTION.queueRelease)
  .reduceMotion(ReduceMotion.System);
export const QUEUE_NEXT_IN = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: COMPOSER_CARD_RISE }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: CHAT_EASE_OUT },
})
  .duration(CHAT_MOTION.queueRelease)
  .reduceMotion(ReduceMotion.System);
export const COMPOSER_CARD_OUT = new Keyframe({
  0: { opacity: 1 },
  100: { opacity: 0, easing: CHAT_EASE_IN_OUT },
})
  .duration(CHAT_MOTION.latestOut)
  .reduceMotion(ReduceMotion.System);

export const CHAT_SCALE = {
  bubbleFrom: 0.97,
  sendSoftFrom: 0.92,
  latestFrom: 0.85,
  latestPressed: 1.12,
} as const;

export const ROW_ORIGIN = { transformOrigin: "0% 0%" } as const;
export const ROW_IN = new Keyframe({
  0: { opacity: 0, transform: [{ scale: CHAT_SCALE.bubbleFrom }] },
  100: { opacity: 1, transform: [{ scale: 1 }], easing: CHAT_EASE_OUT },
})
  .duration(CHAT_MOTION.replyAppear)
  .reduceMotion(ReduceMotion.System);
export const ROW_SWAP_IN = FadeIn.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);
export const ROW_SWAP_OUT = FadeOut.duration(ACTIVITY_SWAP_MS).easing(CHAT_EASE_OUT).reduceMotion(ReduceMotion.Never);

// Hysteresis for the latest button: it appears once the end is this far away and hides only when
// the end is this close again, so small drifts near the end don't make it blink.
export const LATEST_SHOW_DISTANCE = 100;
export const LATEST_HIDE_DISTANCE = 24;

// A sync that finishes sooner than this never shows its status line.
export const SYNC_STATUS_SKIP_MS = 250;

export function chatTiming(duration: number, easing = CHAT_EASE_OUT) {
  return { duration, easing, reduceMotion: ReduceMotion.System };
}
