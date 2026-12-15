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
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { diag } from "@/shared/lib/diag-log";
import { useFontScale } from "@/shared/lib/font-scale";
import { CHAT_SPRING, REDUCED_FADE_MS, STATUS_PILL } from "../model/chat-motion-tokens";
import {
  type MorphShift,
  type MorphSize,
  type MorphStart,
  morphClipShifts,
  morphDuration,
  morphFrom,
  morphGrowth,
  morphLabelOpacity,
  morphNarrowed,
  morphShape,
  morphTrail,
  morphWordsClip,
  morphWordsOpacity,
} from "../model/reply-morph";
import { closePillSlot, pillRectFor } from "../model/reply-pill";
import { type ReplyPill, ReplyPillsContext } from "./chat-activity-row";
import { ChatMotionTuningContext } from "./chat-motion-tuning";
import { ComposerEdgeContext } from "./composer-emerge";
import { placeInList } from "./list-frame";

// Give up on a bubble or a pill that can't be placed after this many frames.
const MEASURE_FRAMES = 4;

// Where the pill stood from the bubble's corner when the reply took over, and whether it grew from it.
// A pill measured before something above moved shows here as an offset.
function logMorphFrom(left: number, top: number, grown: boolean, standing: boolean) {
  diag("chat.morphFrom", { left, top, grown, standing });
}
// The bubble's top padding and one line of its text, at the default type size: the room its first
// line needs.
const FIRST_LINE_PADDING = 12;
const FIRST_LINE_TEXT = 22;
const LABEL_LINES = 2;
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };
const CLIP_CORNER = { borderCurve: "circular" } as const;
const CLIPS = { overflow: "hidden" } as const;
const NO_SIZE = { width: 0, height: 0 };
// A leaving row is put out this many frames after its surface is placed: in the frame itself the
// surface was not drawn yet on the phone, and the chat showed no pill for that frame.
const HIDE_AFTER_FRAMES = 2;
// The duet pill's own word swap: the words going rise out by this much and the words coming rise in.
const WORDS_RISE = 6;
// How long a pill takes to close in before its reply grows out of it, its status words going as it
// does. Without it a one-line reply barely wider than the pill only swapped its words on the phone.
const CLOSE_MS = 220;
const CLOSE_EASE = { easing: Easing.bezier(0.25, 0.1, 0.25, 1), reduceMotion: ReduceMotion.Never };

type Start = MorphStart & { pillWidth: number; closeBy: number };
type Clip = { radius: number; shifts: MorphShift[] };
type Appear = { opacity: number; scale: number };

function shownSize(width: number, height: number): MorphSize | null {
  "worklet";
  return width >= 0 && height >= 0 ? { width, height } : null;
}

// A reply that takes over from its waiting row grows its bubble's surface out of that row's status
// surface: from the pill's place to the bubble's on one progress, the status words fading first and
// the reply's words showing once their first line has room. The bubble itself has its final size
// from the start; only its backdrop moves, so the words are never wrapped again. Without a pill that
// can be placed against the bubble, the surface and the words only fade in.
export function useReplyMorph(
  offered: ReplyPill | null,
  radius: number,
  trailing = false,
  live = false,
  appear?: DerivedValue<Appear>,
) {
  // One reply takes one pill, once: a bubble mounted again later is simply there.
  const [pill] = useState(() => (offered && !offered.taken ? offered : null));
  const [trails] = useState(trailing);
  const slots = useContext(ReplyPillsContext)?.slots;
  const morphMs = useContext(ChatMotionTuningContext).replyMorphMs;
  const list = useContext(ComposerEdgeContext)?.list;
  const rootRef = useAnimatedRef<ViewInstance>();
  const key = pill?.key;
  const look = pill?.look;
  const pillRadius = look?.radius ?? STATUS_PILL.radius;
  const outline = look ? (look.outlined ? 1 : 0) : 1;
  const token = pill?.token;
  const hide = pill?.hide;
  const progress = useSharedValue(pill ? 0 : 1);
  const start = useSharedValue<Start | null>(null);
  // The bubble's size now. A reply can get more words while its surface grows.
  const box = useSharedValue<MorphSize | null>(null);
  const resolved = useSharedValue(!pill);
  const hideIn = useSharedValue(0);
  // How far the pill has closed in, 0 to 1, before the progress starts.
  const closed = useSharedValue(0);
  const tries = useSharedValue(0);
  const shownWidth = useSharedValue(-1);
  const shownHeight = useSharedValue(-1);
  const streaming = useSharedValue(live);
  const resting = useSharedValue(false);
  const [morphing, setMorphing] = useState(pill !== null);
  const watchRef = useRef<FrameCallback | null>(null);
  const finish = useCallback(() => {
    setMorphing(false);
  }, []);
  // A row that stays is told once its place has been read, so it can offer a fresh one.
  const standing = pill?.standing ?? false;
  const handOver = useCallback(() => {
    if (pill?.standing) pill.handed?.(pill.token);
  }, [pill]);
  const rest = useCallback(() => {
    watchRef.current?.setActive(false);
  }, []);
  const watch = useFrameCallback(
    () => {
      "worklet";
      const bubble = measure(rootRef);
      if (resolved.get()) {
        const waiting = hideIn.get();
        if (waiting > 0) {
          hideIn.set(waiting - 1);
          if (waiting === 1) hide?.set(1);
        }
        const kept = box.get();
        const sized = bubble && bubble.width > 0 && bubble.height > 0;
        if (sized && (kept?.width !== bubble.width || kept?.height !== bubble.height)) {
          box.set({ width: bubble.width, height: bubble.height });
          if (shownWidth.get() < 0 || shownHeight.get() < 0) {
            shownWidth.set(bubble.width);
            shownHeight.set(bubble.height);
          } else {
            shownWidth.set(withSpring(bubble.width, CHAT_SPRING.follow));
            shownHeight.set(withSpring(bubble.height, CHAT_SPRING.follow));
          }
        }
        const now = box.get();
        const caught = now !== null && shownWidth.get() === now.width && shownHeight.get() === now.height;
        if (!streaming.get() && progress.get() >= 1 && caught && !resting.get()) {
          resting.set(true);
          scheduleOnRN(rest);
        }
        return;
      }
      // Only the place measured for this reply's own task: an earlier one is never read as its own.
      const measuredFrom = slots && key && token ? pillRectFor(slots.get(), key, token) : null;
      const placed = bubble && bubble.width > 0 && bubble.height > 0 && list ? placeInList(list, bubble) : null;
      // The duet's row is only as tall as its pill, and an update takes the row's place: the pill's
      // top is the bubble's. Its measure can predate a row above that changed in the same commit,
      // such as the read mark going, which would start the surface that far off.
      const from = measuredFrom && standing && look && placed ? { ...measuredFrom, y: placed.contentY } : measuredFrom;
      const ready = bubble && placed && from;
      if (!ready && tries.get() + 1 < MEASURE_FRAMES) {
        tries.set(tries.get() + 1);
        return;
      }
      resolved.set(true);
      // The place is handed over, or given up on: nothing reads it again.
      if (slots && key && token) slots.set(closePillSlot(slots.get(), key, token));
      if (key) scheduleOnRN(handOver);
      const grown = ready
        ? morphFrom(from, { x: bubble.pageX, y: placed.contentY, width: bubble.width, height: bubble.height })
        : null;
      const closeBy = from && grown && look?.closesTo ? Math.max(0, from.width - look.closesTo) : 0;
      if (from && grown) start.set({ ...grown, pillWidth: from.width, closeBy });
      // A row that leaves is put out in the frame its surface takes over, so only one pill shows.
      if (hide && !standing) {
        if (grown) hideIn.set(HIDE_AFTER_FRAMES);
        else hide.set(withTiming(1, { ...LINEAR, duration: REDUCED_FADE_MS }));
      }
      // The top is logged as measured, so a row above that moved still shows.
      if (measuredFrom && placed && bubble)
        scheduleOnRN(
          logMorphFrom,
          Math.round(measuredFrom.x - bubble.pageX),
          Math.round(measuredFrom.y - placed.contentY),
          grown !== null,
          standing,
        );
      if (bubble && bubble.width > 0 && bubble.height > 0) {
        box.set({ width: bubble.width, height: bubble.height });
        shownWidth.set(bubble.width);
        shownHeight.set(bubble.height);
      }
      const grow = withTiming(1, { ...LINEAR, duration: morphDuration(grown, morphMs, REDUCED_FADE_MS) }, () => {
        "worklet";
        scheduleOnRN(finish);
      });
      if (closeBy > 0) {
        closed.set(withTiming(1, { ...CLOSE_EASE, duration: CLOSE_MS }));
        progress.set(withDelay(CLOSE_MS, grow));
      } else progress.set(grow);
    },
    pill !== null || trails,
  );
  useEffect(() => {
    watchRef.current = watch;
  }, [watch]);
  useEffect(() => {
    streaming.set(live);
    if (!live || !(pill !== null || trails)) return;
    resting.set(false);
    watchRef.current?.setActive(true);
  }, [live, pill, trails, streaming, resting]);
  useLayoutEffect(() => {
    if (!pill) return;
    pill.taken = true;
    // The real bubble is owed even if no frame ever comes.
    const timer = setTimeout(
      () => {
        progress.set(1);
        finish();
        handOver();
      },
      (morphMs + CLOSE_MS) * 3,
    );
    return () => clearTimeout(timer);
  }, [pill, progress, finish, handOver, morphMs]);
  const surface = useAnimatedStyle(() => {
    const kept = start.get();
    const from = kept && morphNarrowed(kept, kept.closeBy, closed.get());
    const p = progress.get();
    const now = box.get();
    const shown = shownSize(shownWidth.get(), shownHeight.get());
    const trail = morphTrail(now, shown);
    if (!from) {
      const entering = pill ? null : appear?.get();
      return {
        opacity: entering ? entering.opacity : p,
        transform: [{ scale: entering ? entering.scale : 1 }],
        left: 0,
        top: 0,
        right: trail.right,
        bottom: trail.bottom,
        borderRadius: radius,
        borderWidth: 0,
      };
    }
    const size = shown ?? now ?? from;
    const shape = morphShape(from, size, p, pillRadius, radius);
    return {
      opacity: 1,
      transform: [{ scale: 1 }],
      left: shape.left,
      top: shape.top,
      right: shape.right + trail.right,
      bottom: shape.bottom + trail.bottom,
      borderRadius: shape.radius,
      borderWidth: outline * (1 - morphGrowth(p)),
    };
  });
  // A pill without a fill starts the surface clear: the bubble's grey comes in as it grows.
  const fill = useAnimatedStyle(() => {
    const from = start.get();
    return { opacity: from && look && !look.filled ? morphGrowth(progress.get()) : 1 };
  });
  const dotShown = useAnimatedStyle(() => ({
    opacity: start.get() ? morphLabelOpacity(progress.get()) : 0,
  }));
  // The status words go as the pill closes in, or over the start of the growth without that.
  const status = useAnimatedStyle(() => {
    const from = start.get();
    const going = from && from.closeBy > 0 ? 1 - closed.get() : 1;
    const shown = from ? Math.min(going, morphLabelOpacity(progress.get())) : 0;
    return {
      opacity: shown,
      transform: [{ translateY: look ? -WORDS_RISE * (1 - shown) : 0 }],
      width: from
        ? Math.max(0, from.pillWidth - (look ? look.labelX + look.labelRight : 2 * (STATUS_PILL.paddingX + 1)))
        : 0,
    };
  });
  const dot = look?.dot;
  const label =
    pill && morphing ? (
      <>
        {dot && pill.accent ? (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: "absolute",
                left: dot.x,
                top: (look.height - dot.size) / 2,
                width: dot.size,
                height: dot.size,
                borderRadius: dot.size / 2,
                backgroundColor: pill.accent,
              },
              dotShown,
            ]}
          />
        ) : null}
        <Animated.View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[
            look
              ? { position: "absolute", left: look.labelX, top: 0, height: look.height, justifyContent: "center" }
              : { position: "absolute", left: STATUS_PILL.paddingX, top: STATUS_PILL.paddingY },
            status,
          ]}
        >
          <Typography.Paragraph type="body-sm" numberOfLines={look ? 1 : LABEL_LINES} style={{ color: pill.color }}>
            {pill.label}
          </Typography.Paragraph>
        </Animated.View>
      </>
    ) : null;
  const active = pill !== null || trails;
  const rise = look ? WORDS_RISE : 0;
  const words = { progress, start, closed, box, shownWidth, shownHeight, radius, pillRadius, rise, clips: active };
  return { active, morphing: active && morphing, rootRef, surface, fill, words, label };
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
  const { progress, start, closed, box, shownWidth, shownHeight, radius, pillRadius, rise, clips } = morph;
  const scale = PixelRatio.get();
  const firstLine = FIRST_LINE_PADDING + FIRST_LINE_TEXT * useFontScale();
  const clip = useDerivedValue<Clip>(() => {
    const begun = start.get();
    const from = begun && morphNarrowed(begun, begun.closeBy, closed.get());
    const kept = box.get();
    const shown = shownSize(shownWidth.get(), shownHeight.get());
    const now = shown ?? kept ?? from ?? NO_SIZE;
    const trail = morphTrail(kept, shown);
    const shape = morphWordsClip(from, now, progress.get(), pillRadius, radius, scale, trail);
    return { radius: shape.radius, shifts: morphClipShifts(shape) };
  });
  const shown = useAnimatedStyle(() => {
    const kept = start.get();
    const from = kept && morphNarrowed(kept, kept.closeBy, closed.get());
    const shift = clip.get().shifts[4];
    const now = shownSize(shownWidth.get(), shownHeight.get()) ?? box.get() ?? from ?? NO_SIZE;
    const opacity = morphWordsOpacity(from, now, progress.get(), firstLine);
    // Out of a pill, the words rise into place as they come in, as the pill's own words did.
    return {
      opacity,
      transform: [{ translateX: shift?.x ?? 0 }, { translateY: (shift?.y ?? 0) + (from ? rise * (1 - opacity) : 0) }],
    };
  });
  return (
    <ClipLayer clip={clip} index={0} clips={clips}>
      <ClipLayer clip={clip} index={1} clips={clips}>
        <ClipLayer clip={clip} index={2} clips={clips}>
          <ClipLayer clip={clip} index={3} clips={clips}>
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
