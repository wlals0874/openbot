import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { type ColorValue, StyleSheet, Text, type ViewInstance } from "react-native";
import Animated, {
  type AnimatedRef,
  Easing,
  measure,
  type SharedValue,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useFrameCallback,
  useSharedValue,
} from "react-native-reanimated";
import { runOnUISync, scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { CHAT_SCALE, CHAT_SPRING, SEND_FILL_MS, SEND_SHARPEN_MS, SEND_SOFT_OPACITY } from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";

// A sent message leaves the composer as a ghost of its own text: the text block takes the bubble
// colour where it stands, spanning from the text to the composer's far edge, then rises into its
// row, narrowing to the right-aligned bubble on the same curve as the list push. The real row stays hidden until the ghost covers it exactly.
const GHOST_TIMEOUT_MS = 1600;
const LANDING_TOLERANCE = 0.5;
const LANDED_PROGRESS = 0.999;
// A ghost waits this many frames for the list push, so both start on the same frame.
const PUSH_WAIT_FRAMES = 4;
const BUBBLE_PADDING_X = 16;
const BUBBLE_PADDING_Y = 12;
const MAX_REVEALED = 24;
const SHARPEN = Easing.out(Easing.cubic);

type GhostFrame = { x: number; y: number; width: number; height: number };
type WindowFrame = { pageX: number; pageY: number; width: number; height: number };

export type GhostText = {
  text: string;
  lines: number;
  visibleLines: number;
  textWidth: number;
  lineHeight: number;
  textTop: number;
  color: ColorValue;
};

type GhostOrigin = { frame: GhostFrame; fieldWidth: number; scroll: number };

type GhostBubble = {
  id: string;
  targetRef: AnimatedRef<ViewInstance>;
  className: string;
  style: ComponentProps<typeof Animated.View>["style"];
  children: ReactNode;
};

type Flight = { id: string; text: GhostText; origin: GhostOrigin; bubble: GhostBubble | null };

function frameInRoot(frame: WindowFrame, root: WindowFrame): GhostFrame {
  "worklet";
  return { x: frame.pageX - root.pageX, y: frame.pageY - root.pageY, width: frame.width, height: frame.height };
}

export function useSendGhost(moving: SharedValue<boolean>, cardRef: AnimatedRef<ViewInstance>) {
  const rootRef = useAnimatedRef<ViewInstance>();
  const fieldRef = useAnimatedRef<ViewInstance>();
  const inputScroll = useSharedValue(0);
  const revealed = useSharedValue<string[]>([]);
  const captured = useRef<{ text: GhostText; origin: GhostOrigin } | null>(null);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [flights, setFlights] = useState<Flight[]>([]);

  const reveal = useCallback(
    (id: string) => {
      scheduleOnUI(() => {
        "worklet";
        const shown = revealed.get();
        if (!shown.includes(id)) revealed.set([...shown.slice(1 - MAX_REVEALED), id]);
      });
    },
    [revealed],
  );

  const finish = useCallback(
    (id: string) => {
      const timer = timers.current.get(id);
      if (timer !== undefined) clearTimeout(timer);
      timers.current.delete(id);
      reveal(id);
      setFlights((current) =>
        current.some((flight) => flight.id === id) ? current.filter((f) => f.id !== id) : current,
      );
    },
    [reveal],
  );

  // Called by the composer before it clears: where the text stands now, line by line. Measured
  // synchronously so the ghost is drawn in the same frame the field empties.
  const capture = useCallback(
    (text: GhostText) => {
      const { textTop, textWidth, visibleLines, lineHeight } = text;
      const origin = runOnUISync(() => {
        "worklet";
        const root = measure(rootRef);
        const field = measure(fieldRef);
        const card = measure(cardRef);
        if (!root || !field || !card || field.width <= 0) return null;
        const at = frameInRoot(field, root);
        const x = at.x - BUBBLE_PADDING_X;
        return {
          frame: {
            x,
            y: at.y + textTop - BUBBLE_PADDING_Y,
            width: Math.max(textWidth + BUBBLE_PADDING_X * 2, frameInRoot(card, root).x + card.width - x),
            height: visibleLines * lineHeight + BUBBLE_PADDING_Y * 2,
          },
          fieldWidth: field.width,
          scroll: inputScroll.get(),
        };
      });
      captured.current = origin ? { text, origin } : null;
    },
    [cardRef, fieldRef, inputScroll, rootRef],
  );

  // Called with the row the send became, in the same update that adds the row.
  const start = useCallback(
    (id: string) => {
      const sent = captured.current;
      captured.current = null;
      if (!sent) {
        reveal(id);
        return;
      }
      setFlights((current) => [...current.filter((flight) => flight.id !== id), { id, ...sent, bubble: null }]);
      timers.current.set(
        id,
        setTimeout(() => finish(id), GHOST_TIMEOUT_MS),
      );
    },
    [finish, reveal],
  );

  const register = useCallback((bubble: GhostBubble) => {
    setFlights((current) =>
      current.some((flight) => flight.id === bubble.id && flight.bubble !== bubble)
        ? current.map((flight) => (flight.id === bubble.id ? { ...flight, bubble } : flight))
        : current,
    );
  }, []);

  const cancelAll = useCallback(() => {
    for (const id of timers.current.keys()) finish(id);
  }, [finish]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const ids = useMemo(() => flights.map((flight) => flight.id), [flights]);
  const context = useMemo(() => ({ ids, revealed, register }), [ids, revealed, register]);
  return {
    rootRef,
    fieldRef,
    inputScroll,
    revealed,
    moving,
    flights,
    capture,
    start,
    finish,
    cancelAll,
    context,
  };
}

type SendGhost = ReturnType<typeof useSendGhost>;
export type SendGhostRegistration = SendGhost["context"];
export type SendGhostCapture = Pick<SendGhost, "fieldRef" | "inputScroll" | "capture">;
export const SendGhostContext = createContext<SendGhostRegistration | null>(null);

export function SendGhostLayer({ ghost }: { ghost: SendGhost }) {
  if (!ghost.flights.length) return null;
  return (
    <Animated.View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { zIndex: 20 }]}
    >
      {ghost.flights.map((flight) => (
        <FlyingGhost key={flight.id} ghost={ghost} flight={flight} />
      ))}
    </Animated.View>
  );
}

function FlyingGhost({
  ghost: { rootRef, revealed, moving, finish },
  flight: { id, text, origin, bubble },
}: {
  ghost: SendGhost;
  flight: Flight;
}) {
  const targetRef = bubble?.targetRef;
  const elapsed = useSharedValue(-1);
  const progress = useSharedValue(0);
  const waited = useSharedValue(0);
  // The row where the push started and where it is now. The ghost keeps its offset from the row
  // and lets it decay with the push, so it rides the list and ends on the row exactly.
  const anchor = useSharedValue<GhostFrame | null>(null);
  const row = useSharedValue<GhostFrame | null>(null);
  const landed = useSharedValue(false);
  useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    if (landed.get()) return;
    elapsed.set(elapsed.get() < 0 ? 0 : elapsed.get() + Math.min(timeSincePreviousFrame ?? 16, 17));
    if (!targetRef) return;
    const root = measure(rootRef);
    const target = measure(targetRef);
    if (!root || !target || target.width <= 0 || target.height <= 0) return;
    const now = frameInRoot(target, root);
    row.set(now);
    const from = anchor.get();
    if (!from) {
      waited.set(waited.get() + 1);
      if (!moving.get() && waited.get() < PUSH_WAIT_FRAMES) return;
      anchor.set(now);
      progress.set(withChatSpring(1, CHAT_SPRING.push));
      return;
    }
    const p = progress.get();
    if (p < LANDED_PROGRESS) return;
    const box = ghostBox(origin.frame, from, now, p);
    const off = Math.max(
      Math.abs(box.x - now.x),
      Math.abs(box.y - now.y),
      Math.abs(box.width - now.width),
      Math.abs(box.height - now.height),
    );
    if (off > LANDING_TOLERANCE) return;
    landed.set(true);
    const shown = revealed.get();
    revealed.set([...shown.slice(1 - MAX_REVEALED), id]);
    scheduleOnRN(finish, id);
  });
  const frameStyle = useAnimatedStyle(() => {
    if (landed.get()) return { opacity: 0 };
    const from = anchor.get();
    const now = row.get();
    const box = from && now ? ghostBox(origin.frame, from, now, progress.get()) : origin.frame;
    const soft = SHARPEN(Math.min(1, Math.max(0, elapsed.get()) / SEND_SHARPEN_MS));
    return {
      opacity: SEND_SOFT_OPACITY + (1 - SEND_SOFT_OPACITY) * soft,
      left: box.x,
      top: box.y,
      width: box.width,
      height: box.height,
      transform: [{ scaleY: CHAT_SCALE.sendSoftFrom + (1 - CHAT_SCALE.sendSoftFrom) * soft }],
    };
  });
  const fillStyle = useAnimatedStyle(() => ({
    opacity: Math.min(1, Math.max(0, elapsed.get()) / SEND_FILL_MS),
  }));
  // Text that wraps the same in the bubble crossfades in place. Text that wraps differently would show
  // both layouts at once, so the composer's lines go first and the bubble's follow, overlapping little.
  const rewraps = useDerivedValue(() => {
    const width = row.get()?.width;
    return text.lines > 1 || (width !== undefined && text.textWidth > width - 2 * BUBBLE_PADDING_X + 0.5);
  });
  const composerTextStyle = useAnimatedStyle(() => ({
    opacity: 1 - Math.min(1, Math.max(0, elapsed.get()) / (rewraps.get() ? SEND_SHARPEN_MS / 2 : SEND_SHARPEN_MS)),
    width: origin.fieldWidth,
    transform: [{ translateY: -origin.scroll }],
  }));
  const bubbleTextStyle = useAnimatedStyle(() => {
    const from = rewraps.get() ? SEND_SHARPEN_MS / 3 : 0;
    return {
      opacity: Math.min(1, Math.max(0, elapsed.get() - from) / (SEND_SHARPEN_MS - from)),
      width: row.get()?.width ?? origin.frame.width,
    };
  });
  return (
    <Animated.View
      style={[{ position: "absolute", borderRadius: 22, borderCurve: "circular", overflow: "hidden" }, frameStyle]}
    >
      {bubble ? (
        <Animated.View className={bubble.className} style={[bubble.style, StyleSheet.absoluteFill, fillStyle]} />
      ) : null}
      <Animated.View
        style={[{ position: "absolute", top: BUBBLE_PADDING_Y, left: BUBBLE_PADDING_X }, composerTextStyle]}
      >
        <Text className="font-sans" style={{ fontSize: 16, lineHeight: 22, color: text.color }}>
          {text.text}
        </Text>
      </Animated.View>
      {bubble ? (
        <Animated.View className="absolute top-0 left-0 px-4 py-3" style={bubbleTextStyle}>
          {bubble.children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

function ghostBox(origin: GhostFrame, from: GhostFrame, now: GhostFrame, p: number): GhostFrame {
  "worklet";
  const rest = 1 - p;
  return {
    x: now.x + (origin.x - from.x) * rest,
    y: now.y + (origin.y - from.y) * rest,
    width: origin.width + (now.width - origin.width) * p,
    height: origin.height + (now.height - origin.height) * p,
  };
}
