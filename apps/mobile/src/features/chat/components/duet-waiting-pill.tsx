import { Typography } from "heroui-native";
import { useThemeColor } from "heroui-native/hooks";
import { createContext, useContext, useEffect, useState } from "react";
import { type ColorValue, StyleSheet, View, type ViewInstance } from "react-native";
import Animated, {
  type AnimatedRef,
  Easing,
  FadeIn,
  FadeOut,
  interpolateColor,
  measure,
  ReduceMotion,
  type SharedValue,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnUI } from "react-native-worklets";
import { useReducedMotion } from "@/shared/lib/motion";
import type { OpenBotIcon } from "@/shared/ui/icons";
import { CHAT_CURVE, curveAt } from "../model/chat-motion-curves";

// The duet's waiting row: the dot of the read mark under the last message turns red and flies down into
// the row, where it becomes three dots in a grey pill. After a moment the pill opens out to the right
// into the status and stays open: a later status only changes its words, its width following them.
// Only the chat motion lab shows it (ChatMotionTuning.duetWaiting).
export const DUET_PILL = { height: 44, dotsWidth: 64 } as const;

const DOT = 8;
const DOT_X = 16;
const LABEL_X = DOT_X + DOT + 10;
const PAD_RIGHT = 16;
// What a reply that grows out of this pill starts from: its round ends, its words past the dot, no
// outline once it is open.
// A held pill never opened: its reply grows out of a round "…" where the pill would have been.
export const DUET_QUIET_LOOK = {
  radius: DUET_PILL.height / 2,
  labelX: 14,
  labelRight: 14,
  height: DUET_PILL.height,
  outlined: false,
};
export const DUET_QUIET_LABEL = "…";

export const DUET_PILL_LOOK = {
  radius: DUET_PILL.height / 2,
  labelX: LABEL_X,
  labelRight: PAD_RIGHT,
  height: DUET_PILL.height,
  outlined: false,
};
const DOTS_SIZE = 7;
const WAVE_MS = 1000;
const MEASURE_ROOM = 1000;
// The duet's outline is barely there: the line, not the fill, at this share of the text colour.
const OUTLINE_ALPHA = 0.14;
// Milliseconds, all on CSS ease. From the duet recording: the dot flies for 300ms and grows to full
// size in its first 130ms, the pill starts opening 233ms after the dot leaves, and its words rise 6pt
// into place over 250ms, brightening over the first 200ms, once it is nearly open. The recording opens
// the pill over 350ms; it opens and closes over 450ms here, a little slower by request. The close to
// three dots is not in the recording, nor a status replacing another: the old words rise 6pt out as the
// new ones rise in, over 180ms, while the pill eases to its new width over 300ms (proposals).
const FLY_MS = 300;
const FLY_GROW_MS = 130;
const DOT_IN = [0, 80] as const;
const OPEN = [100, 550] as const;
const OPEN_AFTER_FLY_MS = 233;
const WORDS_IN = [400, 600] as const;
const WORDS_RISE = [400, 650] as const;
const RISE = 6;
const SWAP_MS = 180;
const RESIZE_MS = 300;
// The three dots give way to the dot as the pill opens again.
const REOPEN_FADE_MS = 150;
// How long the three dots show before the pill opens into the status.
const DOTS_HOLD_MS = 600;
const CLOSE = [1020, 1470] as const;
const DOTS_IN = [1320, 1470] as const;
// In the first pass the landed dot gives way to the three dots as the pill takes their width.
const DOTS_FORM = [OPEN[1] - 200, OPEN[1]] as const;
export const READ_AFTER_MS = 900;
const READ_TURN_MS = 100;
// In the chat the word fades in slowly, sliding a little in from the right.
const READ_FADE_MS = 400;
const READ_SLIDE = 6;
const READ_STAY_MS = 700;
// The waiting dot breathes: it grows by this share and back, once in this time.
const BREATH_MS = 1200;
const BREATH_GROW = 0.3;
const ICON = 14;
const ICON_SWAP_MS = 150;
const RECEIPT_IN_MS = 450;
const RECEIPT_DOT = 5;
// The read mark tucks up under its bubble and sits a little in from the bubble's right edge.
const RECEIPT_LIFT = 10;
const RECEIPT_INSET = 16;
const LINEAR = { easing: Easing.linear, reduceMotion: ReduceMotion.Never };
const EASE = { easing: Easing.bezier(0.25, 0.1, 0.25, 1), reduceMotion: ReduceMotion.Never };
const WORDS_PLACE = { position: "absolute", left: LABEL_X, top: 0, bottom: 0, justifyContent: "center" } as const;
const ROUND = { borderRadius: DUET_PILL.height / 2, borderCurve: "circular" } as const;

// The read mark under the last sent message. Its dot is where the waiting row's dot flies from, once.
// The lab reads its message after a set time; the chat says when the agent has taken it in (read),
// and the mark's word shows only from then.
export type DuetReceipt = {
  messageId: string | null;
  label: string;
  dotRef: AnimatedRef<ViewInstance>;
  flown: SharedValue<boolean>;
  read?: boolean;
  // The agent's own colour for the dot once read; the theme's accent otherwise.
  color?: string;
};
export const DuetReceiptContext = createContext<DuetReceipt | null>(null);

function stage(t: number, span: readonly [number, number]): number {
  "worklet";
  return Math.min(1, Math.max(0, (t - span[0]) / (span[1] - span[0])));
}

function eased(t: number, span: readonly [number, number]): number {
  "worklet";
  return curveAt(CHAT_CURVE.ease, stage(t, span));
}

export function DuetReadReceipt({ receipt }: { receipt: DuetReceipt }) {
  const { flown, dotRef, label } = receipt;
  const told = receipt.read !== undefined;
  const isRead = receipt.read === true;
  const read = useSharedValue(0);
  const grey = useThemeColor("muted");
  const themeAccent = useThemeColor("accent");
  const red = receipt.color ?? themeAccent;
  useEffect(() => {
    flown.set(false);
    if (!told) read.set(withDelay(READ_AFTER_MS, withTiming(1, { ...LINEAR, duration: READ_TURN_MS })));
  }, [flown, read, told]);
  useEffect(() => {
    if (told) read.set(withTiming(isRead ? 1 : 0, { ...EASE, duration: READ_FADE_MS }));
  }, [told, isRead, read]);
  const word = useAnimatedStyle(() =>
    told ? { opacity: read.get(), transform: [{ translateX: READ_SLIDE * (1 - read.get()) }] } : { opacity: 1 },
  );
  const dot = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(read.get(), [0, 1], [grey, red]),
    opacity: flown.get() ? 0 : 1,
    transform: [{ scale: 1 + 0.4 * read.get() }],
  }));
  return (
    <Animated.View
      entering={FadeIn.delay(RECEIPT_IN_MS).duration(150)}
      exiting={FadeOut.duration(150)}
      style={{
        flexDirection: "row",
        alignSelf: "flex-end",
        alignItems: "center",
        gap: 5,
        marginTop: -RECEIPT_LIFT,
        paddingRight: RECEIPT_INSET,
      }}
    >
      <Animated.View
        ref={dotRef}
        collapsable={false}
        style={[{ width: RECEIPT_DOT, height: RECEIPT_DOT, borderRadius: RECEIPT_DOT / 2 }, dot]}
      />
      <Animated.View style={word}>
        <Typography.Paragraph type="body-xs" style={{ color: grey }}>
          {label}
        </Typography.Paragraph>
      </Animated.View>
    </Animated.View>
  );
}

export function DuetWaitingPill({
  label,
  room,
  foreground,
  muted,
  accent,
  icon = null,
  hold = false,
  fill,
  pillRef,
}: {
  label: string;
  // The width the row has for the pill. A longer status is cut to one line.
  room: number;
  foreground: ColorValue;
  muted: ColorValue;
  accent: ColorValue;
  // The line icon of the step the agent is on: it takes the dot's place once the pill is open.
  icon?: OpenBotIcon | null;
  // The dot stays on the read mark and the pill unseen: the agent answers without tools so far.
  hold?: boolean;
  fill?: string;
  pillRef: AnimatedRef<ViewInstance>;
}) {
  const reducedMotion = useReducedMotion();
  const receipt = useContext(DuetReceiptContext);
  const [measured, setMeasured] = useState({ label: "", width: 0 });
  const wordsWidth = measured.width;
  const shownWords = room > 0 ? Math.min(wordsWidth, Math.max(0, room - LABEL_X - PAD_RIGHT)) : wordsWidth;
  const dotRef = useAnimatedRef<ViewInstance>();
  const clock = useSharedValue(0);
  const lead = useSharedValue(0);
  const flight = useSharedValue({ x: 0, y: 0 });
  const flying = useSharedValue(false);
  const labelWidth = useSharedValue(0);
  // A status replaced while its words show: 0 to 1 as the old words leave and the new ones come.
  const swap = useSharedValue(1);
  const reopened = useSharedValue(1);
  // The first pass: the dot lands and becomes three dots, and the status is not open yet.
  const intro = useSharedValue(true);
  // Where the pill opens from: the dot at first, the three dots when a later status reopens it.
  const openFrom = useSharedValue<number>(DUET_PILL.height);
  // The dot breathes while it waits in the pill: 0 to 1 and back.
  const breath = useSharedValue(0);
  useEffect(() => {
    if (reducedMotion) return;
    breath.set(withRepeat(withTiming(1, { ...EASE, duration: BREATH_MS / 2 }), -1, true));
  }, [breath, reducedMotion]);
  // 0 for the dot, 1 for the icon.
  const iconOn = useSharedValue(0);
  const Icon = useStickyIcon(icon);
  useEffect(() => {
    const on = icon ? 1 : 0;
    iconOn.set(reducedMotion ? on : withTiming(on, { ...LINEAR, duration: ICON_SWAP_MS }));
  }, [icon, iconOn, reducedMotion]);
  useEffect(() => {
    const width = LABEL_X + shownWords + PAD_RIGHT;
    labelWidth.set(
      labelWidth.get() > 0 && !reducedMotion ? withTiming(width, { ...EASE, duration: RESIZE_MS }) : width,
    );
  }, [shownWords, labelWidth, reducedMotion]);
  const ready = wordsWidth > 0;
  // A new status of the same turn takes the old one's place while its words show; once the pill has
  // closed, it reopens the pill from its three dots, shows the words, and closes it.
  const [shown, setShown] = useState({ label: "", words: 0 });
  const [leaving, setLeaving] = useState({ label: "", words: 0 });
  const measuredLabel = measured.label;
  useEffect(() => {
    if (!ready || measuredLabel !== label || measuredLabel === shown.label) return;
    setShown({ label: measuredLabel, words: shownWords });
    if (!shown.label || reducedMotion) return;
    // The old words wait unseen; they leave only if the new ones swap in over them.
    setLeaving(shown);
    scheduleOnUI(() => {
      "worklet";
      // The dots show first; the pill opens into whichever status is current then.
      if (intro.get()) return;
      const t = clock.get() - lead.get();
      const resting = lead.get() + WORDS_RISE[1];
      // Still flying in or opening: the new words come in as the old ones would have, and the pill
      // stays open after.
      if (t < WORDS_IN[0]) {
        clock.set(withTiming(resting, { ...LINEAR, duration: WORDS_RISE[1] - t }));
        return;
      }
      // Open: the words swap in place and the pill stays open.
      if (t < CLOSE[0]) {
        swap.set(0);
        swap.set(withTiming(1, { ...LINEAR, duration: SWAP_MS }));
        clock.set(resting);
        return;
      }
      // Closing or closed: reopen from the width it has now, with the dot in its place, and stay open.
      const start = openFrom.get();
      const open = start + (labelWidth.get() - start) * eased(t, OPEN);
      openFrom.set(open + (DUET_PILL.dotsWidth - open) * eased(t, CLOSE));
      flying.set(false);
      reopened.set(0);
      reopened.set(withTiming(1, { ...LINEAR, duration: REOPEN_FADE_MS }));
      clock.set(lead.get() + OPEN[0]);
      clock.set(withTiming(resting, { ...LINEAR, duration: WORDS_RISE[1] - OPEN[0] }));
    });
  }, [
    ready,
    measuredLabel,
    label,
    shown,
    shownWords,
    reducedMotion,
    clock,
    lead,
    openFrom,
    swap,
    labelWidth,
    flying,
    reopened,
    intro,
  ]);
  useEffect(() => {
    if (!ready || clock.get() > 0) return;
    if (reducedMotion) {
      // The pill shows open with its words, and stays so.
      intro.set(false);
      clock.set(WORDS_RISE[1]);
      return;
    }
    // In the chat the dot waits, unseen, until the read mark under the message has read.
    if (hold || (receipt?.messageId && receipt.read === false)) return;
    const from = receipt?.dotRef;
    const flown = receipt?.flown;
    const fly = () =>
      scheduleOnUI(() => {
        "worklet";
        // Fly from the read mark's dot when it is there and hasn't flown yet.
        const start = from && flown && !flown.get() ? measure(from) : null;
        const end = start ? measure(dotRef) : null;
        if (start && end && flown && start.width > 0) {
          flight.set({
            x: start.pageX + start.width / 2 - (end.pageX + end.width / 2),
            y: start.pageY + start.height / 2 - (end.pageY + end.height / 2),
          });
          lead.set(OPEN_AFTER_FLY_MS - OPEN[0]);
          flying.set(true);
          flown.set(true);
        }
        const formed = lead.get() + OPEN[1];
        clock.set(
          withTiming(formed, { ...LINEAR, duration: formed }, (finished) => {
            "worklet";
            if (!finished) return;
            // From the dots, after a moment, open into the status and stay open.
            intro.set(false);
            openFrom.set(DUET_PILL.dotsWidth);
            flying.set(false);
            reopened.set(0);
            reopened.set(withDelay(DOTS_HOLD_MS, withTiming(1, { ...LINEAR, duration: REOPEN_FADE_MS })));
            const resting = lead.get() + WORDS_RISE[1];
            clock.set(lead.get() + OPEN[0]);
            clock.set(withDelay(DOTS_HOLD_MS, withTiming(resting, { ...LINEAR, duration: WORDS_RISE[1] - OPEN[0] })));
          }),
        );
      });
    // The lab's mark reads on its own time; it does not hold the dot.
    if (!receipt?.messageId || receipt.read !== true) {
      fly();
      return;
    }
    // The read mark shows as read a moment before its dot leaves.
    const stay = setTimeout(fly, READ_STAY_MS);
    return () => clearTimeout(stay);
  }, [ready, hold, reducedMotion, receipt, clock, lead, flight, flying, dotRef, intro, openFrom, reopened]);
  const box = useAnimatedStyle(() => {
    const t = clock.get() - lead.get();
    if (intro.get()) return { width: DUET_PILL.height + (DUET_PILL.dotsWidth - DUET_PILL.height) * eased(t, OPEN) };
    const start = openFrom.get();
    const open = start + (labelWidth.get() - start) * eased(t, OPEN);
    return { width: open + (DUET_PILL.dotsWidth - open) * eased(t, CLOSE) };
  });
  const outline = useAnimatedStyle(() => {
    const t = clock.get() - lead.get();
    if (intro.get()) return { opacity: 0 };
    return { opacity: OUTLINE_ALPHA * stage(t, OPEN) * (1 - stage(t, CLOSE)) };
  });
  // The grey fill of the dots: it sweeps in as they form or as the pill closes, and fades as it opens.
  const sweep = useAnimatedStyle(() => {
    const t = clock.get() - lead.get();
    const shown = intro.get() ? eased(t, OPEN) : Math.max(eased(t, CLOSE), 1 - reopened.get());
    return { width: `${shown * 100}%` };
  });
  const dot = useAnimatedStyle(() => {
    const flew = flying.get();
    const t = clock.get() - lead.get();
    const left = flew ? 1 - curveAt(CHAT_CURVE.ease, Math.min(1, clock.get() / FLY_MS)) : 0;
    const grown = flew ? curveAt(CHAT_CURVE.ease, Math.min(1, clock.get() / FLY_GROW_MS)) : 1;
    const away = flight.get();
    const breathing = flew ? 1 : 1 + BREATH_GROW * breath.get();
    return {
      opacity: intro.get()
        ? (flew ? 1 : stage(t, DOT_IN)) * (1 - stage(t, DOTS_FORM))
        : stage(t, DOT_IN) * (1 - stage(t, CLOSE)) * reopened.get() * (1 - iconOn.get()),
      transform: [
        { translateX: away.x * left },
        { translateY: away.y * left },
        { scale: (RECEIPT_DOT / DOT + (1 - RECEIPT_DOT / DOT) * grown) * breathing },
      ],
    };
  });
  const iconStyle = useAnimatedStyle(() => {
    const t = clock.get() - lead.get();
    const on = intro.get() ? 0 : iconOn.get();
    return {
      opacity: stage(t, DOT_IN) * (1 - stage(t, CLOSE)) * reopened.get() * on,
      transform: [{ scale: 0.6 + 0.4 * on }],
    };
  });
  const words = useAnimatedStyle(() => {
    const t = clock.get() - lead.get();
    const coming = curveAt(CHAT_CURVE.ease, swap.get());
    return {
      opacity: intro.get() ? 0 : eased(t, WORDS_IN) * coming * (1 - eased(t, CLOSE)),
      transform: [{ translateY: RISE * (1 - eased(t, WORDS_RISE)) + RISE * (1 - coming) }],
    };
  });
  const left = useAnimatedStyle(() => {
    const going = curveAt(CHAT_CURVE.ease, swap.get());
    return { opacity: 1 - going, transform: [{ translateY: -RISE * going }] };
  });
  const dots = useAnimatedStyle(() => {
    const t = clock.get() - lead.get();
    return { opacity: intro.get() ? stage(t, DOTS_FORM) : Math.max(stage(t, DOTS_IN), 1 - reopened.get()) };
  });
  return (
    <View>
      {/* The words' own width, measured where nothing narrows them. */}
      <View pointerEvents="none" style={{ position: "absolute", opacity: 0, left: 0, top: 0, width: MEASURE_ROOM }}>
        <View
          key={label}
          style={{ alignSelf: "flex-start" }}
          onLayout={(event) => setMeasured({ label, width: Math.ceil(event.nativeEvent.layout.width) })}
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
      >
        <Animated.View
          className={fill ? undefined : "bg-control/60"}
          style={[{ position: "absolute", left: 0, top: 0, bottom: 0 }, fill ? { backgroundColor: fill } : null, sweep]}
        />
        <Animated.View style={[StyleSheet.absoluteFill, ROUND, { borderWidth: 1, borderColor: foreground }, outline]} />
        {leaving.label ? (
          <Animated.View style={[WORDS_PLACE, left]}>
            <Typography.Paragraph type="body-sm" numberOfLines={1} style={{ color: muted, width: leaving.words }}>
              {leaving.label}
            </Typography.Paragraph>
          </Animated.View>
        ) : null}
        <Animated.View style={[WORDS_PLACE, words]}>
          <Typography.Paragraph
            type="body-sm"
            numberOfLines={1}
            style={{ color: muted, width: shown.label ? shown.words : shownWords }}
          >
            {shown.label || label}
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
      {/* Outside the pill, which clips: the dot flies in from the read mark. */}
      <Animated.View
        ref={dotRef}
        collapsable={false}
        pointerEvents="none"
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
      {Icon ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              left: DOT_X + DOT / 2 - ICON / 2,
              top: (DUET_PILL.height - ICON) / 2,
              width: ICON,
              height: ICON,
            },
            iconStyle,
          ]}
        >
          <Icon size={ICON} color={accent} strokeWidth={2} />
        </Animated.View>
      ) : null}
    </View>
  );
}

// The last icon given, kept while the dot comes back over it.
function useStickyIcon(icon: OpenBotIcon | null): OpenBotIcon | null {
  // A component is a function, so the state holds it behind one.
  const [kept, setKept] = useState<OpenBotIcon | null>(() => icon);
  if (icon && icon !== kept) setKept(() => icon);
  return icon ?? kept;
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
