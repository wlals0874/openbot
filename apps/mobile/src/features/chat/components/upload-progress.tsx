import { useThemeColor } from "heroui-native/hooks";
import { createContext, useContext, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  type CSSTransitionProperties,
  cubicBezier,
  Easing,
  type SharedValue,
  useAnimatedProps,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle } from "react-native-svg";
import { useReducedMotion } from "@/shared/lib/motion";
import { useText } from "@/shared/lib/text";
import { Check, X } from "@/shared/ui/icons";
import { FILL } from "../model/attachment-frame";

const GLIDE = 180;
const EASE_OUT = cubicBezier(0.23, 1, 0.32, 1);
const SETTLE = Easing.bezier(0.23, 1, 0.32, 1);
const UPLOAD_SETTLE_MS = 420;
export const UPLOAD_BLUR_RADIUS = 24;

export function useGlidingProgress(progress: number) {
  const reducedMotion = useReducedMotion();
  const value = useSharedValue(progress);
  useEffect(() => {
    value.set(reducedMotion ? progress : withTiming(progress, { duration: GLIDE, easing: Easing.linear }));
  }, [progress, reducedMotion, value]);
  return value;
}

// Progress keeps moving between the upload's reports: it eases to each one, then creeps a little
// further toward the end, never past CREEP_CAP and never back. The last stretch eases out to the end.
const CREEP_CAP = 0.9;
const CREEP_SHARE = 0.35;
const CREEP_MS = 2400;
const REACH_MS = 280;
const FINISH_MS = 320;

export function useCreepingProgress(progress: number) {
  const reducedMotion = useReducedMotion();
  const value = useSharedValue(progress);
  useEffect(() => {
    if (reducedMotion) {
      value.set(progress);
      return;
    }
    if (progress >= 1) {
      value.set(withTiming(1, { duration: FINISH_MS, easing: SETTLE }));
      return;
    }
    const from = Math.max(progress, value.get());
    const reach = withTiming(from, { duration: REACH_MS, easing: SETTLE });
    value.set(
      from >= CREEP_CAP
        ? reach
        : withSequence(
            reach,
            withTiming(from + (CREEP_CAP - from) * CREEP_SHARE, {
              duration: CREEP_MS,
              easing: Easing.out(Easing.quad),
            }),
          ),
    );
  }, [progress, reducedMotion, value]);
  return value;
}

// Whether the photo flying from the composer has landed on its row. A row with no flight has.
export const PhotoLandedContext = createContext<SharedValue<boolean> | null>(null);
const VEIL_IN_MS = 520;

// How much of the upload blur shows. A photo lands sharp, as it left the composer, and the blur
// gathers over it after that, so the flight hands over without a jump.
function useUploadVeil() {
  const reducedMotion = useReducedMotion();
  const landed = useContext(PhotoLandedContext);
  const veil = useSharedValue(1);
  useAnimatedReaction(
    () => landed?.get() ?? true,
    (now, before) => {
      if (!now) veil.set(0);
      else if (before === false && !reducedMotion)
        veil.set(withTiming(1, { duration: VEIL_IN_MS, easing: Easing.inOut(Easing.quad) }));
      else if (before !== true) veil.set(1);
    },
    [reducedMotion],
  );
  return veil;
}

export function useUploadReveal(upload: number | undefined) {
  const [lingering, setLingering] = useState(false);
  useEffect(() => {
    if (upload !== undefined) {
      setLingering(true);
      return;
    }
    const timer = setTimeout(() => setLingering(false), UPLOAD_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [upload]);
  const shownUpload = upload ?? (lingering ? 1 : undefined);
  const value = useCreepingProgress(shownUpload ?? 1);
  const veil = useUploadVeil();
  const revealStyle = useAnimatedStyle(() => ({ opacity: value.get() }));
  const veilStyle = useAnimatedStyle(() => ({ opacity: veil.get() * (1 - value.get()) }));
  return { shownUpload, revealStyle, veilStyle };
}

const CIRCLE_SIZE = 22;
const CIRCLE_STROKE = 2.5;
const CIRCLE_RADIUS = (CIRCLE_SIZE - CIRCLE_STROKE) / 2;
const CIRCLE_LENGTH = 2 * Math.PI * CIRCLE_RADIUS;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const CROSSFADE: CSSTransitionProperties = {
  transitionProperty: ["opacity", "transform"],
  transitionDuration: 200,
  transitionTimingFunction: EASE_OUT,
};

export function UploadProgressCircle({ progress }: { progress: number }) {
  const { t } = useText();
  const [accent, track] = useThemeColor(["accent", "border"]);
  const value = useGlidingProgress(progress);
  const done = progress >= 1;
  const arcProps = useAnimatedProps(() => ({
    strokeDashoffset: CIRCLE_LENGTH * (1 - value.get()),
    strokeOpacity: value.get() > 0.002 ? 1 : 0,
  }));
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={done ? t("mobile.chat.upload.uploaded") : t("mobile.chat.upload.uploadingLabel")}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(progress * 100) }}
      className="items-center justify-center"
      style={{ width: CIRCLE_SIZE, height: CIRCLE_SIZE }}
    >
      <Animated.View
        style={{ position: "absolute", opacity: done ? 0 : 1, transform: [{ scale: done ? 0.9 : 1 }], ...CROSSFADE }}
      >
        <Svg width={CIRCLE_SIZE} height={CIRCLE_SIZE} style={{ transform: [{ rotate: "-90deg" }] }}>
          <Circle
            cx={CIRCLE_SIZE / 2}
            cy={CIRCLE_SIZE / 2}
            r={CIRCLE_RADIUS}
            stroke={track}
            strokeWidth={CIRCLE_STROKE}
            fill="none"
          />
          <AnimatedCircle
            cx={CIRCLE_SIZE / 2}
            cy={CIRCLE_SIZE / 2}
            r={CIRCLE_RADIUS}
            stroke={accent}
            strokeWidth={CIRCLE_STROKE}
            strokeLinecap="round"
            strokeDasharray={[CIRCLE_LENGTH, CIRCLE_LENGTH]}
            fill="none"
            animatedProps={arcProps}
          />
        </Svg>
      </Animated.View>
      <Animated.View style={{ opacity: done ? 1 : 0, transform: [{ scale: done ? 1 : 0.9 }], ...CROSSFADE }}>
        <Check size={16} color={String(accent)} />
      </Animated.View>
    </View>
  );
}

const RING_SIZE = 44;
const RING_STROKE = 2.5;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2 - 3;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
// The arc always shows a sliver, so a send that waits for its first bytes already reads as started.
const RING_START = 0.06;
const RING_TURN_MS = 1400;
const RING_FADE: CSSTransitionProperties = {
  transitionProperty: ["opacity", "transform"],
  transitionDuration: 260,
  transitionTimingFunction: EASE_OUT,
};

export interface UploadCancel {
  cancel: () => void;
  cancelling: boolean;
  label: string;
}

// The ring over a photo or video being sent. It turns on the UI thread, so it keeps moving while the app's
// own thread is busy, and it holds the cancel button, so the row does not need a line of its own for it.
export function MediaUploadRing({ progress, cancel }: { progress: number | undefined; cancel?: UploadCancel }) {
  const reducedMotion = useReducedMotion();
  const shown = progress !== undefined && progress < 1;
  const value = useCreepingProgress(Math.max(RING_START, progress ?? 1));
  const turn = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion || !shown) return;
    turn.set(0);
    turn.set(withRepeat(withTiming(360, { duration: RING_TURN_MS, easing: Easing.linear }), -1));
  }, [reducedMotion, shown, turn]);
  const turnStyle = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.get() - 90}deg` }] }));
  const arcProps = useAnimatedProps(() => ({ strokeDashoffset: RING_LENGTH * (1 - value.get()) }));
  return (
    <View pointerEvents="box-none" className="items-center justify-center" style={FILL}>
      <Animated.View
        pointerEvents={shown ? "auto" : "none"}
        style={{ opacity: shown ? 1 : 0, transform: [{ scale: shown || reducedMotion ? 1 : 0.85 }], ...RING_FADE }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={cancel?.label}
          accessibilityState={{ disabled: !cancel || cancel.cancelling, busy: cancel?.cancelling }}
          accessible={Boolean(cancel)}
          disabled={!cancel || cancel.cancelling}
          hitSlop={8}
          onPress={cancel?.cancel}
          className="items-center justify-center rounded-full bg-black/45"
          style={{ width: RING_SIZE, height: RING_SIZE, opacity: cancel?.cancelling ? 0.5 : 1 }}
        >
          <Animated.View style={[{ position: "absolute" }, turnStyle]}>
            <Svg width={RING_SIZE} height={RING_SIZE}>
              <Circle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                stroke="rgba(255,255,255,0.25)"
                strokeWidth={RING_STROKE}
                fill="none"
              />
              <AnimatedCircle
                cx={RING_SIZE / 2}
                cy={RING_SIZE / 2}
                r={RING_RADIUS}
                stroke="white"
                strokeWidth={RING_STROKE}
                strokeLinecap="round"
                strokeDasharray={[RING_LENGTH, RING_LENGTH]}
                fill="none"
                animatedProps={arcProps}
              />
            </Svg>
          </Animated.View>
          {cancel ? <X size={16} color="white" /> : null}
        </Pressable>
      </Animated.View>
    </View>
  );
}
