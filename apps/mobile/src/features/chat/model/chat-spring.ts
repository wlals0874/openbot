import { type AnimationCallback, type AnimationObject, defineAnimation } from "react-native-reanimated";
import type { CHAT_SPRING } from "./chat-motion-tokens";

type ChatSpring = (typeof CHAT_SPRING)[keyof typeof CHAT_SPRING];

interface ChatSpringAnimation extends AnimationObject<number> {
  current: number;
  toValue: number;
  velocity: number;
  span: number;
  omega: number;
  lastTimestamp: number;
  stepped: boolean;
}

const FRAME_MS = 1000 / 60;
// The longest step a chat spring takes in one frame. A dropped frame is caught up, so the push keeps
// its time. A longer stall, such as the keyboard keeper taking focus during a second send, is not: a
// spring that caught up on it would jump in one frame.
const MAX_STEP_MS = 2 * FRAME_MS;
// A spring rests once it is this share of its distance away and slow.
const REST_SHARE = 1e-3;
// The fastest a chat spring moves from rest, in points per second. A long move, such as the push for a
// bubble taller than the screen, takes longer instead of crossing the screen in a few frames; a short
// one keeps its curve. The floor keeps a very long move from crawling.
const MAX_SPEED = 2000;
const MIN_OMEGA = 9;

// A critically damped spring that catches up at most one dropped frame, and whose first step is one frame
// long. A retarget keeps the running velocity when it still points at the new target, so a second send continues the push.
// Typed as the number it animates, like Reanimated's own animations, so it can be set on a shared value.
export function withChatSpring(
  toValue: number,
  spring: ChatSpring,
  reduceMotion?: boolean,
  callback?: AnimationCallback,
): number;
export function withChatSpring(
  toValue: number,
  spring: ChatSpring,
  reduceMotion = false,
  callback?: AnimationCallback,
): number | ChatSpringAnimation {
  "worklet";
  return defineAnimation<ChatSpringAnimation>(toValue, () => {
    "worklet";
    const springOmega = Math.sqrt(spring.stiffness / spring.mass);

    function onFrame(animation: ChatSpringAnimation, now: number): boolean {
      // The first step is one frame whenever in the frame the push began, so every push draws the same curve.
      const dt =
        (animation.stepped ? Math.min(Math.max(now - animation.lastTimestamp, 0), MAX_STEP_MS) : FRAME_MS) / 1000;
      animation.lastTimestamp = now;
      animation.stepped = true;
      const omega = animation.omega;
      const offset = animation.current - animation.toValue;
      const carry = animation.velocity + omega * offset;
      const decay = Math.exp(-omega * dt);
      const next = (offset + carry * dt) * decay;
      const velocity = (animation.velocity - omega * carry * dt) * decay;
      const rest = animation.span * REST_SHARE;
      if (next * offset < 0 || (Math.abs(next) < rest && Math.abs(velocity) < rest * omega)) {
        animation.current = animation.toValue;
        animation.velocity = 0;
        return true;
      }
      animation.current = animation.toValue + next;
      animation.velocity = velocity;
      return false;
    }

    function onStart(
      animation: ChatSpringAnimation,
      value: number,
      now: number,
      previous: Partial<ChatSpringAnimation> | null | undefined,
    ): void {
      animation.current = value;
      const velocity = previous?.velocity ?? 0;
      // Inertia is kept only while it still points at the new target.
      animation.velocity = (animation.toValue - value) * velocity > 0 ? velocity : 0;
      animation.span = Math.max(Math.abs(animation.toValue - value), 1e-3);
      // From rest, a critically damped spring peaks at omega * span / e.
      animation.omega = Math.min(springOmega, Math.max(MIN_OMEGA, (MAX_SPEED * Math.E) / animation.span));
      animation.lastTimestamp = previous?.lastTimestamp || now;
    }

    const animation: ChatSpringAnimation = {
      onFrame,
      onStart,
      toValue,
      current: toValue,
      velocity: 0,
      span: 1,
      omega: springOmega,
      lastTimestamp: 0,
      stepped: false,
      callback,
      reduceMotion,
    };
    return animation;
  });
}
