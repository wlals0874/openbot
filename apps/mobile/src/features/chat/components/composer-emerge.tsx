import {
  type ComponentProps,
  createContext,
  type PropsWithChildren,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { ViewInstance } from "react-native";
import Animated, {
  type AnimatedRef,
  Easing,
  type FrameCallback,
  measure,
  ReduceMotion,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useReducedMotion } from "@/shared/lib/motion";
import {
  CHAT_SCALE,
  CHAT_SPRING,
  REDUCED_FADE_MS,
  REPLY_RISE_FROM,
  SEND_SHARPEN_MS,
  SEND_SOFT_OPACITY,
  WAITING_FADE_MS,
} from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";

// Rows that join the end of the list start out behind the composer and are pushed into view. The
// list runs under the glass, so without a cut their colour shows through it as they move. These
// rows are cut at the composer's top edge, and a reply rises from just below that edge.
export type ComposerEdge = { cardRef: AnimatedRef<ViewInstance>; moving: SharedValue<boolean> };
export const ComposerEdgeContext = createContext<ComposerEdge | null>(null);

// Give up on hiding a row that can't be measured after this many frames.
const MEASURE_FRAMES = 4;
// Stop watching once the row has stayed clear of the composer this many frames.
const CLEAR_FRAMES = 20;
const SHARPEN = Easing.out(Easing.cubic);
const GONE = { opacity: 0 };

export function ComposerEmerge({
  rise = false,
  leaving = false,
  gone = false,
  exiting,
  children,
}: PropsWithChildren<{
  rise?: boolean;
  leaving?: boolean;
  gone?: boolean;
  exiting?: ComponentProps<typeof Animated.View>["exiting"];
}>) {
  const edge = useContext(ComposerEdgeContext);
  const reducedMotion = useReducedMotion();
  const anchorRef = useAnimatedRef<ViewInstance>();
  const placed = useSharedValue(!edge);
  const tries = useSharedValue(0);
  const shift = useSharedValue(0);
  const lift = useSharedValue(0);
  const elapsed = useSharedValue(rise ? 0 : SEND_SHARPEN_MS);
  const clear = useSharedValue(0);
  const shown = useSharedValue(1);
  // A leaving row fades where it stands. Once it is gone it keeps its room unseen: a row pushed down
  // by the reply above it must not show up again at the composer's edge. Gone is also set on the view
  // itself, so it lands in the same commit as the reply that pushes the row down.
  useLayoutEffect(() => {
    if (gone) shown.set(0);
    else shown.set(leaving ? withTiming(0, { duration: WAITING_FADE_MS, reduceMotion: ReduceMotion.Never }) : 1);
  }, [gone, leaving, shown]);
  const cardRef = edge?.cardRef;
  const moving = edge?.moving;
  // The watch is switched on and off from the JS side: a frame callback can't be toggled on the UI runtime.
  const watchRef = useRef<FrameCallback | null>(null);
  const setWatching = useCallback((on: boolean) => watchRef.current?.setActive(on), []);
  const watch = useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    if (!cardRef) return;
    const card = measure(cardRef);
    const anchor = measure(anchorRef);
    if (!card || !anchor || anchor.height <= 0) {
      tries.set(tries.get() + 1);
      if (tries.get() >= MEASURE_FRAMES) placed.set(true);
      return;
    }
    if (!placed.get()) {
      placed.set(true);
      if (rise && !reducedMotion) {
        lift.set(Math.max(0, card.pageY + REPLY_RISE_FROM - anchor.pageY));
        lift.set(withChatSpring(0, CHAT_SPRING.rise));
      }
    } else {
      elapsed.set(elapsed.get() + Math.min(timeSincePreviousFrame ?? 16, 17));
    }
    // Move the clip so its bottom sits on the composer's top edge, and never above the row's top.
    const next = Math.min(lift.get(), card.pageY - anchor.pageY - anchor.height);
    shift.set(Math.max(next, -anchor.height - 1));
    const settled = next >= 0 && lift.get() === 0 && elapsed.get() >= REDUCED_FADE_MS && !moving?.get();
    clear.set(settled ? clear.get() + 1 : 0);
    if (clear.get() === CLEAR_FRAMES) scheduleOnRN(setWatching, false);
  });
  useEffect(() => {
    watchRef.current = watch;
  }, [watch]);
  useAnimatedReaction(
    () => moving?.get() ?? false,
    (now, before) => {
      if (now && !before) {
        clear.set(0);
        scheduleOnRN(setWatching, true);
      }
    },
  );
  const clipStyle = useAnimatedStyle(() => ({
    opacity: placed.get() ? shown.get() : 0,
    transform: [{ translateY: shift.get() }],
  }));
  const contentStyle = useAnimatedStyle(() => {
    if (!rise) return { transform: [{ translateY: lift.get() - shift.get() }] };
    if (reducedMotion) {
      return {
        opacity: Math.min(1, elapsed.get() / REDUCED_FADE_MS),
        transform: [{ translateY: -shift.get() }],
      };
    }
    const soft = SHARPEN(Math.min(1, elapsed.get() / SEND_SHARPEN_MS));
    return {
      opacity: SEND_SOFT_OPACITY + (1 - SEND_SOFT_OPACITY) * soft,
      transform: [
        { translateY: lift.get() - shift.get() },
        { scaleY: CHAT_SCALE.sendSoftFrom + (1 - CHAT_SCALE.sendSoftFrom) * soft },
      ],
    };
  });
  return (
    <Animated.View ref={anchorRef} collapsable={false} exiting={exiting} style={gone ? GONE : undefined}>
      <Animated.View style={[{ overflow: "hidden" }, clipStyle]}>
        <Animated.View style={[{ transformOrigin: "0% 0%" }, contentStyle]}>{children}</Animated.View>
      </Animated.View>
    </Animated.View>
  );
}
