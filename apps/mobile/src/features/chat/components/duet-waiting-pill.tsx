import { Typography } from "heroui-native";
import { useEffect, useState } from "react";
import { type ColorValue, StyleSheet, View, type ViewInstance } from "react-native";
import Animated, {
  type AnimatedRef,
  Easing,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { useReducedMotion } from "@/shared/lib/motion";
import { CHAT_CURVE, curveAt } from "../model/chat-motion-curves";

// The duet's waiting row, as its recording shows it: a coloured dot, an outlined pill that opens out of
// it to the right, the status words, then a grey fill that sweeps in from the left while the words go
// and the pill closes to three dots. Only the chat motion lab shows it (ChatMotionTuning.duetWaiting).
export const DUET_PILL = { height: 44, dotsWidth: 64 } as const;

const DOT = 8;
const DOT_X = 16;
const LABEL_X = DOT_X + DOT + 10;
const PAD_RIGHT = 16;
const DOTS_SIZE = 7;
const WAVE_MS = 1000;
const MEASURE_ROOM = 1000;
// Milliseconds from the row's arrival, read from the duet recording.
const DOT_IN = [0, 80] as const;
const OPEN = [100, 230] as const;
const WORDS_IN = [230, 330] as const;
const CLOSE = [700, 900] as const;
const DOTS_IN = [800, 900] as const;
const END = CLOSE[1];
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };
const ROUND = { borderRadius: DUET_PILL.height / 2, borderCurve: "circular" } as const;

function stage(t: number, span: readonly [number, number]): number {
  "worklet";
  return Math.min(1, Math.max(0, (t - span[0]) / (span[1] - span[0])));
}

function eased(t: number, span: readonly [number, number]): number {
  "worklet";
  return curveAt(CHAT_CURVE.easeOut, stage(t, span));
}

export function DuetWaitingPill({
  label,
  foreground,
  muted,
  accent,
  fill,
  pillRef,
  onLayout,
}: {
  label: string;
  foreground: ColorValue;
  muted: ColorValue;
  accent: ColorValue;
  fill?: string;
  pillRef: AnimatedRef<ViewInstance>;
  onLayout: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const [wordsWidth, setWordsWidth] = useState(0);
  const clock = useSharedValue(0);
  const labelWidth = useSharedValue(0);
  useEffect(() => {
    if (wordsWidth <= 0) return;
    labelWidth.set(LABEL_X + wordsWidth + PAD_RIGHT);
    if (clock.get() > 0) return;
    clock.set(reducedMotion ? END : withTiming(END, { ...LINEAR, duration: END }));
  }, [wordsWidth, reducedMotion, clock, labelWidth]);
  const box = useAnimatedStyle(() => {
    const t = clock.get();
    const open = DUET_PILL.height + (labelWidth.get() - DUET_PILL.height) * eased(t, OPEN);
    return { width: open + (DUET_PILL.dotsWidth - open) * eased(t, CLOSE) };
  });
  const outline = useAnimatedStyle(() => {
    const t = clock.get();
    return { opacity: stage(t, OPEN) * (1 - stage(t, CLOSE)) };
  });
  const sweep = useAnimatedStyle(() => ({ width: `${eased(clock.get(), CLOSE) * 100}%` }));
  const dot = useAnimatedStyle(() => {
    const t = clock.get();
    return { opacity: stage(t, DOT_IN) * (1 - stage(t, CLOSE)) };
  });
  const words = useAnimatedStyle(() => {
    const t = clock.get();
    return { opacity: stage(t, WORDS_IN) * (1 - eased(t, CLOSE)) };
  });
  const dots = useAnimatedStyle(() => ({ opacity: stage(clock.get(), DOTS_IN) }));
  return (
    <View>
      {/* The words' own width, measured where nothing narrows them. */}
      <View pointerEvents="none" style={{ position: "absolute", opacity: 0, left: 0, top: 0, width: MEASURE_ROOM }}>
        <View
          style={{ alignSelf: "flex-start" }}
          onLayout={(event) => setWordsWidth(Math.ceil(event.nativeEvent.layout.width))}
        >
          <Typography.Paragraph type="body-sm" numberOfLines={1}>
            {label}
          </Typography.Paragraph>
        </View>
      </View>
      <Animated.View
        ref={pillRef}
        collapsable={false}
        style={[{ height: DUET_PILL.height, overflow: "hidden" }, ROUND, box]}
        onLayout={onLayout}
      >
        <Animated.View
          className={fill ? undefined : "bg-control/60"}
          style={[{ position: "absolute", left: 0, top: 0, bottom: 0 }, fill ? { backgroundColor: fill } : null, sweep]}
        />
        <Animated.View className="border border-border" style={[StyleSheet.absoluteFill, ROUND, outline]} />
        <Animated.View
          style={[
            {
              position: "absolute",
              left: DOT_X,
              top: (DUET_PILL.height - DOT) / 2,
              width: DOT,
              height: DOT,
              borderRadius: DOT / 2,
              backgroundColor: accent,
            },
            dot,
          ]}
        />
        <Animated.View
          style={[{ position: "absolute", left: LABEL_X, top: 0, bottom: 0, justifyContent: "center" }, words]}
        >
          <Typography.Paragraph type="body-sm" numberOfLines={1} style={{ color: muted, width: wordsWidth }}>
            {label}
          </Typography.Paragraph>
        </Animated.View>
        <Animated.View
          style={[
            { position: "absolute", left: 0, top: 0, width: DUET_PILL.dotsWidth, height: DUET_PILL.height },
            dots,
          ]}
        >
          <DuetDots color={foreground} animated={!reducedMotion} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

// Three grey dots that rise and darken one after another, as the duet's typing pill does.
export function DuetDots({ color, animated = false }: { color: ColorValue; animated?: boolean }) {
  const wave = useSharedValue(0);
  useEffect(() => {
    if (!animated) return;
    wave.set(withRepeat(withTiming(1, { ...LINEAR, duration: WAVE_MS }), -1));
  }, [animated, wave]);
  return (
    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4 }}>
      <WaveDot wave={wave} index={0} color={color} />
      <WaveDot wave={wave} index={1} color={color} />
      <WaveDot wave={wave} index={2} color={color} />
    </View>
  );
}

function WaveDot({ wave, index, color }: { wave: SharedValue<number>; index: number; color: ColorValue }) {
  const style = useAnimatedStyle(() => {
    const phase = (wave.get() - index * 0.2 + 1) % 1;
    const lift = phase < 0.4 ? Math.sin((phase / 0.4) * Math.PI) : 0;
    return { opacity: 0.35 + 0.45 * lift, transform: [{ translateY: -2.5 * lift }] };
  });
  return (
    <Animated.View
      style={[{ width: DOTS_SIZE, height: DOTS_SIZE, borderRadius: DOTS_SIZE / 2, backgroundColor: color }, style]}
    />
  );
}
