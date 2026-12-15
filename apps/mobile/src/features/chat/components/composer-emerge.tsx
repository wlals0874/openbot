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
import { diag } from "@/shared/lib/diag-log";
import { useReducedMotion } from "@/shared/lib/motion";
import { CHAT_CURVE, curveAt } from "../model/chat-motion-curves";
import {
  CHAT_SCALE,
  CHAT_SPRING,
  REDUCED_FADE_MS,
  REPLY_RISE_FROM,
  SEND_FILL_MS,
  SEND_SHARPEN_MS,
  SEND_SOFT_OPACITY,
  WAITING_FADE_MS,
} from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";
import { ChatMotionTuningContext } from "./chat-motion-tuning";
import { type ListFrame, placeInList } from "./list-frame";

// Rows that join the end of the list start out behind the composer and are pushed into view. The
// list runs under the glass, so without a cut their colour shows through it as they move. These
// rows are cut at the composer's top edge, and a reply rises from just below that edge.
export type ComposerEdge = {
  cardRef: AnimatedRef<ViewInstance>;
  moving: SharedValue<boolean>;
  // Whether the list follows its end: only then do the rows at its end ride the push.
  following?: SharedValue<boolean>;
  list: ListFrame;
};
export const ComposerEdgeContext = createContext<ComposerEdge | null>(null);
// How far a held row stands above its place in the list (ComposerHold). Its measure doesn't see that
// move, so the cut at the composer's edge adds it.
const HeldContext = createContext<SharedValue<number> | null>(null);
// The clock of a rising reply, from its first frame on screen. Its bubble fills in on it, as a sent
// bubble does.
const EmergeClockContext = createContext<SharedValue<number> | null>(null);

export function useEmergeFill(): SharedValue<number> | null {
  return useContext(EmergeClockContext);
}

export function emergeFillOpacity(clock: number): number {
  "worklet";
  return Math.min(1, Math.max(0, clock + 1000 / 60) / SEND_FILL_MS);
}

// A row that starts this far above the composer's edge joined above the end of the list.
const RISE_REACH = REPLY_RISE_FROM + 160;

function logRiseInPlace(from: number) {
  diag("chat.riseInPlace", { from });
}

// Give up on hiding a row that can't be measured after this many frames.
const MEASURE_FRAMES = 4;
// Stop watching once the row has stayed clear of the composer this many frames.
const CLEAR_FRAMES = 20;
const SHARPEN = Easing.out(Easing.cubic);
const GONE = { opacity: 0 };
// A one-line bubble: its text line and padding. A taller reply squashes by no more than this does.
const ONE_LINE = 22 + 24;
// The lab duet's bubble pops out of its tail corner, as a message does on iOS: from half its size to a
// little past its own and back, while it shows over its first frames.
const POP_MS = 350;
const POP_FROM = 0.5;
const POP_SHOW_MS = 80;
const POP_ORIGIN = { left: "0% 100%", right: "100% 100%" } as const;
// The clip's room above and beside a popping bubble, so its overshoot (about 2.6%) is not cut. Only
// the clip's bottom, the composer's edge, cuts it.
const POP_ROOM = { marginTop: -12, paddingTop: 12, marginHorizontal: -10, paddingHorizontal: 10 } as const;
// Its climb from the composer keeps step with the duet's list move.
const POP_RISE = { duration: 400, easing: Easing.bezier(0.25, 0.1, 0.25, 1), reduceMotion: ReduceMotion.Never };

// A reply enters the way a sent message does, mirrored: it rises from the composer's top edge on the
// push curve, fills in, and sharpens from soft on the same clock. Rows of a batch wait their turn.
// A reply that takes the thinking row's place blooms there instead: it fills in and sharpens where
// the row stood, without the climb.
export function ComposerEmerge({
  rise = false,
  bloom = false,
  morph = false,
  pop,
  delay = 0,
  leaving = false,
  gone = false,
  exiting,
  children,
}: PropsWithChildren<{
  rise?: boolean;
  bloom?: boolean;
  // The reply's bubble grows out of the waiting row's surface (useReplyMorph), which is its whole
  // entrance: the row is there from its first frame and neither fills in nor sharpens on top of it.
  morph?: boolean;
  // The lab duet: the bubble grows from the corner its tail would be on instead of filling in.
  pop?: keyof typeof POP_ORIGIN;
  delay?: number;
  leaving?: boolean;
  gone?: boolean;
  exiting?: ComponentProps<typeof Animated.View>["exiting"];
}>) {
  const edge = useContext(ComposerEdgeContext);
  const held = useContext(HeldContext);
  const reducedMotion = useReducedMotion();
  const anchorRef = useAnimatedRef<ViewInstance>();
  const placed = useSharedValue(!edge || morph);
  const tries = useSharedValue(0);
  const shift = useSharedValue(0);
  const lift = useSharedValue(0);
  const elapsed = useSharedValue(rise ? -delay : SEND_SHARPEN_MS);
  const squashFrom = useSharedValue<number>(CHAT_SCALE.sendSoftFrom);
  const clear = useSharedValue(0);
  const shown = useSharedValue(1);
  // The duet's row puts itself out once its reply's surface is placed on it (ChatActivityRow).
  const holds = useContext(ChatMotionTuningContext).duetWaiting && !reducedMotion;
  // A leaving row fades where it stands. Once it is gone it keeps its room unseen: a row pushed down
  // by the reply above it must not show up again at the composer's edge. Gone is also set on the view
  // itself, so it lands in the same commit as the reply that pushes the row down.
  useLayoutEffect(() => {
    if (gone) shown.set(0);
    else if (holds) shown.set(1);
    else shown.set(leaving ? withTiming(0, { duration: WAITING_FADE_MS, reduceMotion: ReduceMotion.Never }) : 1);
  }, [gone, leaving, shown, holds]);
  const cardRef = edge?.cardRef;
  const moving = edge?.moving;
  const list = edge?.list;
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
    // The row's own measure trails a running push; it is placed through the list instead.
    const place = list ? placeInList(list, anchor) : null;
    const top = (place ? place.pageY : anchor.pageY) + (held?.get() ?? 0);
    const rising = rise && !reducedMotion;
    if (!placed.get()) {
      placed.set(true);
      if (rising) {
        squashFrom.set(1 - (1 - CHAT_SCALE.sendSoftFrom) * Math.min(1, ONE_LINE / anchor.height));
        const from = card.pageY + REPLY_RISE_FROM - top;
        // A row that joins above others, such as a steered message or a reply ahead of a later send,
        // is already on screen: it fills in where it stands instead of crossing the list from the
        // composer.
        const above = from > RISE_REACH;
        lift.set(bloom || above ? 0 : Math.max(0, from));
        if (above) scheduleOnRN(logRiseInPlace, Math.round(from));
        if (elapsed.get() >= 0) lift.set(pop ? withTiming(0, POP_RISE) : withChatSpring(0, CHAT_SPRING.push));
      }
    } else {
      const before = elapsed.get();
      elapsed.set(before + Math.min(timeSincePreviousFrame ?? 16, 17));
      if (rising && before < 0 && elapsed.get() >= 0)
        lift.set(pop ? withTiming(0, POP_RISE) : withChatSpring(0, CHAT_SPRING.push));
    }
    // Move the clip so its bottom sits on the composer's top edge, and never above the row's top.
    const next = Math.min(lift.get(), card.pageY - top - anchor.height);
    shift.set(Math.max(next, -anchor.height - 1));
    const settled =
      next >= 0 && lift.get() === 0 && elapsed.get() >= (pop ? POP_MS : REDUCED_FADE_MS) && !moving?.get();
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
    if (morph) return { opacity: 1, transform: [{ translateY: lift.get() - shift.get() }, { scaleY: 1 }] };
    const since = elapsed.get();
    if (pop) {
      const grown = curveAt(CHAT_CURVE.pop, Math.max(0, since) / POP_MS);
      return {
        opacity: since < 0 ? 0 : Math.min(1, since / POP_SHOW_MS),
        transform: [{ translateY: lift.get() - shift.get() }, { scale: POP_FROM + (1 - POP_FROM) * grown }],
      };
    }
    const soft = SHARPEN(Math.min(1, Math.max(0, since) / SEND_SHARPEN_MS));
    const from = squashFrom.get();
    return {
      opacity: since < 0 ? 0 : SEND_SOFT_OPACITY + (1 - SEND_SOFT_OPACITY) * soft,
      transform: [{ translateY: lift.get() - shift.get() }, { scaleY: from + (1 - from) * soft }],
    };
  });
  const content = (
    <Animated.View
      style={[{ transformOrigin: pop && rise ? POP_ORIGIN[pop] : rise ? "50% 50%" : "0% 0%" }, contentStyle]}
    >
      {children}
    </Animated.View>
  );
  return (
    <Animated.View ref={anchorRef} collapsable={false} exiting={exiting} style={gone ? GONE : undefined}>
      <Animated.View style={[{ overflow: "hidden" }, pop && rise ? POP_ROOM : null, clipStyle]}>
        {rise && !reducedMotion ? <EmergeClockContext value={elapsed}>{content}</EmergeClockContext> : content}
      </Animated.View>
    </Animated.View>
  );
}

// The rows at the end of the list, such as the running tool's line, stay above the composer's edge
// while a message joins above them. Its room grows in one frame and the push that makes up for it
// follows, so the rows would dip behind the composer and come back. They are held at the edge until
// the push carries them there. Rows that never stood clear of the composer at this height, such as
// one that just joined, are left to be pushed into view. Rows that give way to a reply aren't held:
// the reply takes their place.
export function ComposerHold({ off = false, children }: PropsWithChildren<{ off?: boolean }>) {
  const edge = useContext(ComposerEdgeContext);
  const boxRef = useAnimatedRef<ViewInstance>();
  const held = useSharedValue(0);
  const clearHeight = useSharedValue(-1);
  const clear = useSharedValue(0);
  const cardRef = edge?.cardRef;
  const moving = edge?.moving;
  const following = edge?.following;
  const list = edge?.list;
  const watchRef = useRef<FrameCallback | null>(null);
  const setWatching = useCallback((on: boolean) => watchRef.current?.setActive(on), []);
  const watch = useFrameCallback(() => {
    "worklet";
    if (!cardRef) return;
    const card = measure(cardRef);
    const box = measure(boxRef);
    if (!card || !box) return;
    const place = list ? placeInList(list, box) : null;
    const top = place ? place.pageY : box.pageY;
    const over = card.pageY - (top + box.height);
    if (held.get() === 0 && over >= 0) clearHeight.set(box.height);
    const holds = !off && box.height > 0 && box.height === clearHeight.get() && (following?.get() ?? false);
    held.set(holds ? Math.min(0, over) : 0);
    clear.set(held.get() === 0 && !moving?.get() ? clear.get() + 1 : 0);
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
  const style = useAnimatedStyle(() => ({ transform: [{ translateY: held.get() }] }));
  if (!edge) return children;
  return (
    <Animated.View ref={boxRef} collapsable={false}>
      <Animated.View style={style}>
        <HeldContext value={held}>{children}</HeldContext>
      </Animated.View>
    </Animated.View>
  );
}
