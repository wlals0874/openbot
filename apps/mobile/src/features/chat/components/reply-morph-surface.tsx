import { Typography } from "heroui-native";
import { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ViewInstance } from "react-native";
import Animated, {
  Easing,
  type FrameCallback,
  measure,
  ReduceMotion,
  useAnimatedRef,
  useAnimatedStyle,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { CHAT_MOTION, REDUCED_FADE_MS, STATUS_PILL } from "../model/chat-motion-tokens";
import {
  type MorphInsets,
  morphFrame,
  morphGrowth,
  morphInsets,
  morphLabelOpacity,
  morphRadius,
  morphTextOpacity,
} from "../model/reply-morph";
import { type ReplyPill, ReplyPillsContext } from "./chat-activity-row";
import { ComposerEdgeContext } from "./composer-emerge";
import { placeInList } from "./list-frame";

// Give up on a bubble or a pill that can't be placed after this many frames.
const MEASURE_FRAMES = 4;
// The bubble's top padding and one line of its text: the room its first line needs.
const FIRST_LINE = 12 + 22;
const LABEL_LINES = 2;
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };

type MorphStart = MorphInsets & { height: number; pillWidth: number };

// A reply that takes over from its waiting row grows its bubble's surface out of that row's status
// surface: from the pill's place to the bubble's on one progress, the status words fading first and
// the reply's words showing once their first line has room. The bubble itself has its final size
// from the start; only its backdrop moves, so the words are never wrapped again. Without a pill that
// can be placed against the bubble, the surface and the words only fade in.
export function useReplyMorph(offered: ReplyPill | null, radius: number) {
  // One reply takes one pill, once: a bubble mounted again later is simply there.
  const [pill] = useState(() => (offered && !offered.taken ? offered : null));
  const rects = useContext(ReplyPillsContext)?.rects;
  const list = useContext(ComposerEdgeContext)?.list;
  const rootRef = useAnimatedRef<ViewInstance>();
  const key = pill?.key;
  const progress = useSharedValue(pill ? 0 : 1);
  const start = useSharedValue<MorphStart | null>(null);
  const resolved = useSharedValue(!pill);
  const tries = useSharedValue(0);
  const [morphing, setMorphing] = useState(pill !== null);
  const watchRef = useRef<FrameCallback | null>(null);
  const finish = useCallback(() => {
    watchRef.current?.setActive(false);
    setMorphing(false);
  }, []);
  const watch = useFrameCallback(() => {
    "worklet";
    if (resolved.get()) return;
    const bubble = measure(rootRef);
    const from = rects && key ? rects.get()[key] : undefined;
    const placed = bubble && bubble.width > 0 && bubble.height > 0 && list ? placeInList(list, bubble) : null;
    const ready = bubble && placed && from;
    if (!ready && tries.get() + 1 < MEASURE_FRAMES) {
      tries.set(tries.get() + 1);
      return;
    }
    resolved.set(true);
    const insets = ready
      ? morphInsets(from, { x: bubble.pageX, y: placed.contentY, width: bubble.width, height: bubble.height })
      : null;
    if (bubble && from && insets) start.set({ ...insets, height: bubble.height, pillWidth: from.width });
    progress.set(
      withTiming(1, { ...LINEAR, duration: insets ? CHAT_MOTION.replyMorph : REDUCED_FADE_MS }, () => {
        "worklet";
        scheduleOnRN(finish);
      }),
    );
  }, pill !== null);
  useEffect(() => {
    watchRef.current = watch;
  }, [watch]);
  useLayoutEffect(() => {
    if (!pill) return;
    pill.taken = true;
    // The real bubble is owed even if no frame ever comes.
    const timer = setTimeout(() => {
      progress.set(1);
      finish();
    }, CHAT_MOTION.replyMorph * 3);
    return () => clearTimeout(timer);
  }, [pill, progress, finish]);
  const surface = useAnimatedStyle(() => {
    const from = start.get();
    const p = progress.get();
    if (!from) return { opacity: p, left: 0, top: 0, right: 0, bottom: 0, borderRadius: radius, borderWidth: 0 };
    const growth = morphGrowth(p);
    const frame = morphFrame(from, growth);
    return {
      opacity: 1,
      ...frame,
      borderRadius: morphRadius(STATUS_PILL.radius, radius, growth, from.height - frame.top - frame.bottom),
      borderWidth: 1 - growth,
    };
  });
  const words = useAnimatedStyle(() => {
    const from = start.get();
    const p = progress.get();
    return { opacity: from ? morphTextOpacity(p, from, FIRST_LINE) : p };
  });
  const status = useAnimatedStyle(() => {
    const from = start.get();
    return {
      opacity: from ? morphLabelOpacity(progress.get()) : 0,
      width: from ? Math.max(0, from.pillWidth - 2 * (STATUS_PILL.paddingX + 1)) : 0,
    };
  });
  const label =
    pill && morphing ? (
      <Animated.View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[{ position: "absolute", left: STATUS_PILL.paddingX, top: STATUS_PILL.paddingY }, status]}
      >
        <Typography.Paragraph type="body-sm" numberOfLines={LABEL_LINES} style={{ color: pill.color }}>
          {pill.label}
        </Typography.Paragraph>
      </Animated.View>
    ) : null;
  return { active: pill !== null, morphing: pill !== null && morphing, rootRef, surface, words, label };
}
