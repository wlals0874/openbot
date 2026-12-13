import { Typography } from "heroui-native";
import {
  type PropsWithChildren,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { PixelRatio, type ViewInstance } from "react-native";
import Animated, {
  type DerivedValue,
  Easing,
  type FrameCallback,
  measure,
  ReduceMotion,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { useFontScale } from "@/shared/lib/font-scale";
import { CHAT_MOTION, REDUCED_FADE_MS, STATUS_PILL } from "../model/chat-motion-tokens";
import {
  type MorphShift,
  type MorphSize,
  type MorphStart,
  morphClipShifts,
  morphDuration,
  morphFrom,
  morphGrowth,
  morphLabelOpacity,
  morphShape,
  morphWordsClip,
  morphWordsOpacity,
} from "../model/reply-morph";
import { closePillSlot, pillRectFor } from "../model/reply-pill";
import { type ReplyPill, ReplyPillsContext } from "./chat-activity-row";
import { ComposerEdgeContext } from "./composer-emerge";
import { placeInList } from "./list-frame";

// Give up on a bubble or a pill that can't be placed after this many frames.
const MEASURE_FRAMES = 4;
// The bubble's top padding and one line of its text, at the default type size: the room its first
// line needs.
const FIRST_LINE_PADDING = 12;
const FIRST_LINE_TEXT = 22;
const LABEL_LINES = 2;
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };
const CLIP_CORNER = { borderCurve: "circular" } as const;
const CLIPS = { overflow: "hidden" } as const;
const NO_SIZE = { width: 0, height: 0 };

type Start = MorphStart & { pillWidth: number };
type Clip = { radius: number; shifts: MorphShift[] };

// A reply that takes over from its waiting row grows its bubble's surface out of that row's status
// surface: from the pill's place to the bubble's on one progress, the status words fading first and
// the reply's words showing once their first line has room. The bubble itself has its final size
// from the start; only its backdrop moves, so the words are never wrapped again. Without a pill that
// can be placed against the bubble, the surface and the words only fade in.
export function useReplyMorph(offered: ReplyPill | null, radius: number) {
  // One reply takes one pill, once: a bubble mounted again later is simply there.
  const [pill] = useState(() => (offered && !offered.taken ? offered : null));
  const slots = useContext(ReplyPillsContext)?.slots;
  const list = useContext(ComposerEdgeContext)?.list;
  const rootRef = useAnimatedRef<ViewInstance>();
  const key = pill?.key;
  const token = pill?.token;
  const progress = useSharedValue(pill ? 0 : 1);
  const start = useSharedValue<Start | null>(null);
  // The bubble's size now. A reply can get more words while its surface grows.
  const box = useSharedValue<MorphSize | null>(null);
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
    const bubble = measure(rootRef);
    if (resolved.get()) {
      const kept = box.get();
      const sized = bubble && bubble.width > 0 && bubble.height > 0;
      if (sized && (kept?.width !== bubble.width || kept?.height !== bubble.height))
        box.set({ width: bubble.width, height: bubble.height });
      return;
    }
    // Only the place measured for this reply's own task: an earlier one is never read as its own.
    const from = slots && key && token ? pillRectFor(slots.get(), key, token) : null;
    const placed = bubble && bubble.width > 0 && bubble.height > 0 && list ? placeInList(list, bubble) : null;
    const ready = bubble && placed && from;
    if (!ready && tries.get() + 1 < MEASURE_FRAMES) {
      tries.set(tries.get() + 1);
      return;
    }
    resolved.set(true);
    // The place is handed over, or given up on: nothing reads it again.
    if (slots && key && token) slots.set(closePillSlot(slots.get(), key, token));
    const grown = ready
      ? morphFrom(from, { x: bubble.pageX, y: placed.contentY, width: bubble.width, height: bubble.height })
      : null;
    if (from && grown) start.set({ ...grown, pillWidth: from.width });
    progress.set(
      withTiming(1, { ...LINEAR, duration: morphDuration(grown, CHAT_MOTION.replyMorph, REDUCED_FADE_MS) }, () => {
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
    const shape = morphShape(from, box.get() ?? from, p, STATUS_PILL.radius, radius);
    return {
      opacity: 1,
      left: shape.left,
      top: shape.top,
      right: shape.right,
      bottom: shape.bottom,
      borderRadius: shape.radius,
      borderWidth: 1 - morphGrowth(p),
    };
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
  const active = pill !== null;
  const words = { progress, start, box, radius, morphing: active && morphing };
  return { active, morphing: active && morphing, rootRef, surface, words, label };
}

// The words of a reply that grows out of its pill. They are laid out once, at the bubble's final
// width, and show only where the surface is: clipped by the same shape the backdrop is drawn from,
// on the same progress. The clip is made of layers that only move (morphClipShifts), so no line is
// wrapped again and no glyph is scaled. From the handover on the layers hold nothing back, and once
// the morph is over they clip nothing at all.
export function ReplyMorphWords({
  morph,
  className,
  children,
}: PropsWithChildren<{
  morph: ReturnType<typeof useReplyMorph>["words"];
  // The bubble's padding. The layers have the bubble's own size, so its words are padded in here.
  className?: string;
}>) {
  const { progress, start, box, radius, morphing } = morph;
  const scale = PixelRatio.get();
  const firstLine = FIRST_LINE_PADDING + FIRST_LINE_TEXT * useFontScale();
  const clip = useDerivedValue<Clip>(() => {
    const from = start.get();
    const now = box.get() ?? from ?? NO_SIZE;
    const shape = morphWordsClip(from, now, progress.get(), STATUS_PILL.radius, radius, scale);
    return { radius: shape.radius, shifts: morphClipShifts(shape) };
  });
  const shown = useAnimatedStyle(() => {
    const from = start.get();
    const shift = clip.get().shifts[4];
    return {
      opacity: morphWordsOpacity(from, box.get() ?? from ?? NO_SIZE, progress.get(), firstLine),
      transform: [{ translateX: shift?.x ?? 0 }, { translateY: shift?.y ?? 0 }],
    };
  });
  return (
    <ClipLayer clip={clip} index={0} clips={morphing}>
      <ClipLayer clip={clip} index={1} clips={morphing}>
        <ClipLayer clip={clip} index={2} clips={morphing}>
          <ClipLayer clip={clip} index={3} clips={morphing}>
            <Animated.View className={className} style={shown}>
              {children}
            </Animated.View>
          </ClipLayer>
        </ClipLayer>
      </ClipLayer>
    </ClipLayer>
  );
}

function ClipLayer({
  clip,
  index,
  clips,
  children,
}: {
  clip: DerivedValue<Clip>;
  index: number;
  clips: boolean;
  children: ReactNode;
}) {
  const moved = useAnimatedStyle(() => {
    const { radius, shifts } = clip.get();
    const shift = shifts[index];
    return { borderRadius: radius, transform: [{ translateX: shift?.x ?? 0 }, { translateY: shift?.y ?? 0 }] };
  });
  return <Animated.View style={[CLIP_CORNER, clips ? CLIPS : undefined, moved]}>{children}</Animated.View>;
}
