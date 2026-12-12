import { Easing, ReduceMotion } from "react-native-reanimated";

// One set of timings for everything that moves in a chat, so sends, replies, the latest button and
// the composer share one rhythm. Curves decelerate without overshoot. The scroll view interpolates changes in content height on the UI thread.
export const CHAT_EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
export const CHAT_EASE_IN_OUT = Easing.bezier(0.45, 0, 0.25, 1);

export const CHAT_MOTION = {
  bubbleIn: 220,
  sendPush: 300,
  batch: 320,
  composerResize: 240,
  replyMorph: 260,
  streamGrow: 120,
  latestIn: 180,
  latestOut: 130,
  latestPress: 90,
} as const;

export const CHAT_SCALE = {
  bubbleFrom: 0.97,
  latestFrom: 0.85,
  latestPressed: 1.12,
} as const;

// Hysteresis for the latest button: it appears once the end is this far away and hides only when
// the end is this close again, so small drifts near the end don't make it blink.
export const LATEST_SHOW_DISTANCE = 100;
export const LATEST_HIDE_DISTANCE = 24;

// A sync that finishes sooner than this never shows its status line.
export const SYNC_STATUS_SKIP_MS = 250;

export function chatTiming(duration: number, easing = CHAT_EASE_OUT) {
  return { duration, easing, reduceMotion: ReduceMotion.System };
}
