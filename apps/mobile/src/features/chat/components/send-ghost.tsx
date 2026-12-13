import { Image } from "expo-image";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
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
  useFrameCallback,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { runOnUISync, scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { diag } from "@/shared/lib/diag-log";
import { CHAT_SCALE, CHAT_SPRING, SEND_FILL_MS, SEND_SHARPEN_MS, SEND_SOFT_OPACITY } from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";
import { type ListFrame, placeInList } from "./list-frame";

// A sent message leaves the composer as a ghost of its own text: the text block takes the bubble
// colour where it stands, spanning from the text to the composer's far edge, then rises into its
// row, narrowing to the right-aligned bubble on the same curve as the list push. The real row stays hidden until the ghost covers it exactly.
// A ghost is always gone this soon after the send, wherever its flight stands.
const GHOST_TIMEOUT_MS = 1000;
// A ghost that can't find its row by then gives way to the row at once.
const GHOST_FIND_MS = 150;
const LANDING_TOLERANCE = 0.5;
const LANDED_PROGRESS = 0.999;
// A ghost waits this many frames for the list push, so both start on the same frame.
const PUSH_WAIT_FRAMES = 4;
// A move of the row inside the list this late in the flight is taken as it comes.
const ABSORB_REST = 0.02;
const BUBBLE_PADDING_X = 16;
const BUBBLE_PADDING_Y = 12;
const MAX_REVEALED = 24;
const SHARPEN = Easing.out(Easing.cubic);
// A photo sent on its own flies from its composer tile into its frame in the row, on the same curve.
// It rounds from the tile's corners to the frame's, and hands over to the row in a short crossfade:
// the row may still draw it blurred while it uploads.
const TILE_RADIUS = 16;
const PHOTO_RADIUS = 18;
// The text keeps its own size and strength through the flight: only the surface behind it starts faint
// and short. Off, the whole ghost does, text included.
const SEND_TEXT_STEADY = true;
// The bubble holds the composer's lines when its row is as tall and as wide as they are, this closely.
const SAME_WRAP_SLACK = 2;
const CAPTURE_FRESH_MS = 500;
const WRAP_UNKNOWN = 0;
const WRAP_SAME = 1;
const WRAP_DIFFERS = 2;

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

export type GhostFill = { className: string; style: ComponentProps<typeof Animated.View>["style"] };

type GhostBubble = { id: string; children: ReactNode };

type Flight = {
  id: string;
  text: GhostText | null;
  image: string | null;
  origin: GhostOrigin;
  fill: GhostFill;
  targetRef: AnimatedRef<ViewInstance>;
  bubble: GhostBubble | null;
};

const NO_FILL: GhostFill = { className: "bg-control/60", style: undefined };

function logLanding(wraps: number, ms: number, found: boolean) {
  diag("chat.ghost.land", {
    wrap: wraps === WRAP_SAME ? "same" : wraps === WRAP_DIFFERS ? "differs" : "unknown",
    ms,
    found,
  });
}

function frameInRoot(frame: WindowFrame, root: WindowFrame): GhostFrame {
  "worklet";
  return { x: frame.pageX - root.pageX, y: frame.pageY - root.pageY, width: frame.width, height: frame.height };
}

export function useSendGhost(moving: SharedValue<boolean>, cardRef: AnimatedRef<ViewInstance>, list: ListFrame) {
  const rootRef = useAnimatedRef<ViewInstance>();
  const fieldRef = useAnimatedRef<ViewInstance>();
  const tileRef = useAnimatedRef<ViewInstance>();
  const inputScroll = useSharedValue(0);
  const revealed = useSharedValue<string[]>([]);
  const captured = useRef<{ text: GhostText | null; image: string | null; origin: GhostOrigin; at: number } | null>(
    null,
  );
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const fill = useRef<GhostFill>(NO_FILL);
  const [flights, setFlights] = useState<Flight[]>([]);
  // The row a ghost flies to takes its ref from here, so the ghost can measure it from the frame the row
  // is drawn, without waiting for the row to report back. A send beyond these slots shows its row without a ghost.
  const slot0 = useAnimatedRef<ViewInstance>();
  const slot1 = useAnimatedRef<ViewInstance>();
  const slot2 = useAnimatedRef<ViewInstance>();
  const slot3 = useAnimatedRef<ViewInstance>();
  const slots = useMemo(() => [slot0, slot1, slot2, slot3], [slot0, slot1, slot2, slot3]);
  const slotOf = useRef(new Map<string, number>());
  // The composer's caret stays hidden while a ghost is still over the composer: the field shrinks
  // under it, and a caret riding down the shrinking lines would show through the ghost.
  const overComposer = useRef(new Set<string>());
  const [caretHidden, setCaretHidden] = useState(false);

  const leaveComposer = useCallback((id: string) => {
    if (!overComposer.current.delete(id)) return;
    if (!overComposer.current.size) setCaretHidden(false);
  }, []);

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
      slotOf.current.delete(id);
      leaveComposer(id);
      reveal(id);
      setFlights((current) =>
        current.some((flight) => flight.id === id) ? current.filter((f) => f.id !== id) : current,
      );
    },
    [leaveComposer, reveal],
  );

  // A photo's flight stays over its row while it hands over.
  const finishAfter = useCallback(
    (id: string, delay: number) => {
      const timer = timers.current.get(id);
      if (timer !== undefined) clearTimeout(timer);
      timers.current.set(
        id,
        setTimeout(() => finish(id), delay),
      );
    },
    [finish],
  );

  // Called by the composer before it clears: where the text stands now, line by line. Measured
  // synchronously so the ghost is drawn in the same frame the field empties.
  const capture = useCallback(
    (text: GhostText) => {
      // Text taller than the composer shows leaves from the part the composer shows: the ghost starts as
      // that window and opens to the whole bubble, its lines sliding to where the bubble holds them.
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
      captured.current = origin ? { text, image: null, origin, at: Date.now() } : null;
      diag("chat.ghost.capture", {
        lines: text.lines,
        shown: visibleLines,
        scroll: origin ? Math.round(origin.scroll) : null,
        measured: origin !== null,
      });
    },
    [cardRef, fieldRef, inputScroll, rootRef],
  );

  // Called before the composer clears its tiles: where the photo's tile stands now.
  const captureImage = useCallback(
    (image: string) => {
      const frame = runOnUISync(() => {
        "worklet";
        const root = measure(rootRef);
        const tile = measure(tileRef);
        if (!root || !tile || tile.width <= 0) return null;
        return frameInRoot(tile, root);
      });
      captured.current = frame
        ? { text: null, image, origin: { frame, fieldWidth: 0, scroll: 0 }, at: Date.now() }
        : null;
    },
    [rootRef, tileRef],
  );

  // Called with the row the send became, in the same update that adds the row.
  const start = useCallback(
    (id: string) => {
      // A capture belongs to the send that follows it at once. One left by a send that was turned down
      // is not flown by a later send.
      const held = captured.current;
      const sent = held && Date.now() - held.at <= CAPTURE_FRESH_MS ? held : null;
      captured.current = null;
      const taken = new Set(slotOf.current.values());
      const slot = slots.findIndex((_ref, index) => !taken.has(index));
      const targetRef = slots[slot];
      if (!sent || !targetRef) {
        reveal(id);
        return;
      }
      slotOf.current.set(id, slot);
      overComposer.current.add(id);
      setCaretHidden(true);
      const flight: Flight = {
        id,
        text: sent.text,
        image: sent.image,
        origin: sent.origin,
        fill: fill.current,
        targetRef,
        bubble: null,
      };
      setFlights((current) => [...current.filter((f) => f.id !== id), flight]);
      timers.current.set(
        id,
        setTimeout(() => finish(id), GHOST_TIMEOUT_MS),
      );
    },
    [finish, reveal, slots],
  );

  // The row hands over what it shows, so the ghost can take on the bubble's own lines.
  const register = useCallback((bubble: GhostBubble) => {
    setFlights((current) =>
      current.some((flight) => flight.id === bubble.id && flight.bubble !== bubble)
        ? current.map((flight) => (flight.id === bubble.id ? { ...flight, bubble } : flight))
        : current,
    );
  }, []);

  const targetFor = useCallback(
    (id: string) => {
      const slot = slotOf.current.get(id);
      return slot === undefined ? undefined : slots[slot];
    },
    [slots],
  );

  // The list keeps the colour of a sent bubble here, so a ghost has it from its first frame.
  const setFill = useCallback((next: GhostFill) => {
    fill.current = next;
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
  const context = useMemo(
    () => ({ ids, revealed, register, targetFor, setFill }),
    [ids, revealed, register, targetFor, setFill],
  );
  return {
    rootRef,
    fieldRef,
    tileRef,
    cardRef,
    list,
    inputScroll,
    revealed,
    moving,
    flights,
    caretHidden,
    capture,
    captureImage,
    start,
    finish,
    finishAfter,
    leaveComposer,
    cancelAll,
    context,
  };
}

type SendGhost = ReturnType<typeof useSendGhost>;
export type SendGhostRegistration = SendGhost["context"];
export type SendGhostCapture = Pick<SendGhost, "fieldRef" | "tileRef" | "inputScroll" | "capture" | "caretHidden">;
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
  ghost: { rootRef, cardRef, list, revealed, moving, finish, finishAfter, leaveComposer },
  flight: { id, text, image, origin, fill, targetRef, bubble },
}: {
  ghost: SendGhost;
  flight: Flight;
}) {
  const elapsed = useSharedValue(-1);
  const startedAt = useSharedValue(-1);
  const progress = useSharedValue(0);
  const waited = useSharedValue(0);
  // How far the ghost starts from its row. The gap closes on the push curve while the ghost rides
  // the row, so it moves with the list and ends on the row exactly.
  const gap = useSharedValue<GhostFrame | null>(null);
  // The row where the list keeps it, and where it is on screen.
  const placed = useSharedValue<GhostFrame | null>(null);
  const row = useSharedValue<GhostFrame | null>(null);
  const landed = useSharedValue(false);
  const left = useSharedValue(false);
  const hasBubble = useSharedValue(false);
  const sinceBubble = useSharedValue(0);
  // Whether the bubble wraps the text as the composer did, known once the row is measured.
  const wrap = useSharedValue(WRAP_UNKNOWN);
  const wrappedHeight = text ? text.lines * text.lineHeight + BUBBLE_PADDING_Y * 2 : 0;
  const wrappedWidth = text ? text.textWidth + BUBBLE_PADDING_X * 2 : 0;
  useLayoutEffect(() => {
    if (bubble) hasBubble.set(true);
  }, [bubble, hasBubble]);
  useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    if (landed.get()) return;
    const step = Math.min(timeSincePreviousFrame ?? 16, 17);
    elapsed.set(elapsed.get() < 0 ? 0 : elapsed.get() + step);
    if (hasBubble.get() && wrap.get() === WRAP_SAME) sinceBubble.set(sinceBubble.get() + step);
    const root = measure(rootRef);
    const target = measure(targetRef);
    const place = root && target && target.width > 0 && target.height > 0 ? placeInList(list, target) : null;
    if (!root || !target || !place) {
      // A row drawn some other way never takes the ghost's ref. It shows at once instead of under a
      // ghost that stands still over the composer.
      if (!gap.get() && elapsed.get() >= GHOST_FIND_MS) {
        landed.set(true);
        const shown = revealed.get();
        revealed.set([...shown.slice(1 - MAX_REVEALED), id]);
        scheduleOnRN(finish, id);
        scheduleOnRN(logLanding, wrap.get(), Math.round(elapsed.get()), false);
      }
      return;
    }
    const now = {
      x: target.pageX - root.pageX,
      y: place.pageY - root.pageY,
      width: target.width,
      height: target.height,
    };
    if (wrap.get() === WRAP_UNKNOWN)
      wrap.set(
        Math.abs(now.height - wrappedHeight) <= SAME_WRAP_SLACK && Math.abs(now.width - wrappedWidth) <= SAME_WRAP_SLACK
          ? WRAP_SAME
          : WRAP_DIFFERS,
      );
    const inList = { x: now.x, y: place.contentY, width: now.width, height: now.height };
    const was = placed.get();
    placed.set(inList);
    row.set(now);
    const closing = gap.get();
    if (!closing) {
      waited.set(waited.get() + 1);
      if (!moving.get() && waited.get() < PUSH_WAIT_FRAMES) return;
      gap.set({
        x: origin.frame.x - now.x,
        y: origin.frame.y - now.y,
        width: origin.frame.width - now.width,
        height: origin.frame.height - now.height,
      });
      startedAt.set(elapsed.get());
      progress.set(withChatSpring(1, CHAT_SPRING.push));
      return;
    }
    const p = progress.get();
    const rest = 1 - p;
    // The list can move the row inside it, such as when it re-measures the row. The ghost does not jump
    // with it: the move joins the distance still to go.
    if (was && rest > ABSORB_REST) {
      gap.set({
        x: closing.x - (inList.x - was.x) / rest,
        y: closing.y - (inList.y - was.y) / rest,
        width: closing.width - (inList.width - was.width) / rest,
        height: closing.height - (inList.height - was.height) / rest,
      });
    }
    if (!left.get()) {
      const card = measure(cardRef);
      const box = ghostBox(now, gap.get() ?? closing, p);
      if (card && box.y + box.height <= card.pageY - root.pageY) {
        left.set(true);
        scheduleOnRN(leaveComposer, id);
      }
    }
    if (p < LANDED_PROGRESS) return;
    const box = ghostBox(now, gap.get() ?? closing, p);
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
    scheduleOnRN(logLanding, wrap.get(), Math.round(elapsed.get()), true);
    if (image) scheduleOnRN(finishAfter, id, SEND_SHARPEN_MS);
    else scheduleOnRN(finish, id);
  });
  // A tall ghost squashes by no more than a one-line one does. A photo keeps its shape.
  const squashFrom = text
    ? 1 - (1 - CHAT_SCALE.sendSoftFrom) * Math.min(1, (text.lineHeight + BUBBLE_PADDING_Y * 2) / origin.frame.height)
    : 1;
  const photoStyle = useAnimatedStyle(() => {
    const closing = gap.get();
    const now = row.get();
    const box = closing && now ? ghostBox(now, closing, progress.get()) : origin.frame;
    return {
      opacity: landed.get() ? withTiming(0, { duration: SEND_SHARPEN_MS, easing: SHARPEN }) : 1,
      left: box.x,
      top: box.y,
      width: box.width,
      height: box.height,
      borderRadius: TILE_RADIUS + (PHOTO_RADIUS - TILE_RADIUS) * Math.min(1, progress.get()),
    };
  });
  const frameStyle = useAnimatedStyle(() => {
    if (landed.get()) return { opacity: 0 };
    const closing = gap.get();
    const now = row.get();
    const box = closing && now ? ghostBox(now, closing, progress.get()) : origin.frame;
    const since = startedAt.get() < 0 ? 0 : elapsed.get() - startedAt.get();
    const soft = SHARPEN(Math.min(1, since / SEND_SHARPEN_MS));
    return {
      opacity: SEND_TEXT_STEADY ? 1 : SEND_SOFT_OPACITY + (1 - SEND_SOFT_OPACITY) * soft,
      left: box.x,
      top: box.y,
      width: box.width,
      height: box.height,
      transform: [{ scaleY: squashFrom + (1 - squashFrom) * soft }],
    };
  });
  // The frame squashes around its centre and the text stands in a layer that undoes it around the same
  // centre, so the lines keep the size and the place they had in the composer.
  const steadyStyle = useAnimatedStyle(() => {
    if (!SEND_TEXT_STEADY) return { transform: [{ scaleY: 1 }] };
    const since = startedAt.get() < 0 ? 0 : elapsed.get() - startedAt.get();
    const soft = SHARPEN(Math.min(1, since / SEND_SHARPEN_MS));
    return { transform: [{ scaleY: 1 / (squashFrom + (1 - squashFrom) * soft) }] };
  });
  const fillStyle = useAnimatedStyle(() => {
    const filled = Math.min(1, Math.max(0, elapsed.get() + 1000 / 60) / SEND_FILL_MS);
    if (!SEND_TEXT_STEADY) return { opacity: filled };
    const since = startedAt.get() < 0 ? 0 : elapsed.get() - startedAt.get();
    const soft = SHARPEN(Math.min(1, since / SEND_SHARPEN_MS));
    return { opacity: filled * (SEND_SOFT_OPACITY + (1 - SEND_SOFT_OPACITY) * soft) };
  });
  // Text that wraps the same in the bubble crossfades in place, however many lines it has. Text that
  // wraps differently would show two layouts at once, so the bubble's lines replace the composer's in
  // one frame. Lines the composer had scrolled slide to their place in the bubble as it opens, and both
  // copies slide together.
  const composerTextStyle = useAnimatedStyle(() => {
    const wraps = wrap.get();
    return {
      opacity:
        wraps === WRAP_DIFFERS ? (hasBubble.get() ? 0 : 1) : 1 - Math.min(1, sinceBubble.get() / SEND_SHARPEN_MS),
      width: origin.fieldWidth,
      transform: [{ translateY: -origin.scroll * (1 - Math.min(1, Math.max(0, progress.get()))) }],
    };
  });
  const bubbleTextStyle = useAnimatedStyle(() => {
    const wraps = wrap.get();
    return {
      opacity: wraps === WRAP_DIFFERS ? 1 : wraps === WRAP_SAME ? Math.min(1, sinceBubble.get() / SEND_SHARPEN_MS) : 0,
      width: row.get()?.width ?? origin.frame.width,
      transform: [{ translateY: -origin.scroll * (1 - Math.min(1, Math.max(0, progress.get()))) }],
    };
  });
  if (image)
    return (
      <Animated.View style={[{ position: "absolute", borderCurve: "continuous", overflow: "hidden" }, photoStyle]}>
        <Image source={image} contentFit="cover" transition={0} style={StyleSheet.absoluteFill} />
      </Animated.View>
    );
  if (!text) return null;
  return (
    <Animated.View
      style={[{ position: "absolute", borderRadius: 22, borderCurve: "circular", overflow: "hidden" }, frameStyle]}
    >
      <Animated.View className={fill.className} style={[fill.style, StyleSheet.absoluteFill, fillStyle]} />
      <Animated.View style={[StyleSheet.absoluteFill, steadyStyle]}>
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
    </Animated.View>
  );
}

function ghostBox(now: GhostFrame, gap: GhostFrame, p: number): GhostFrame {
  "worklet";
  const rest = 1 - p;
  return {
    x: now.x + gap.x * rest,
    y: now.y + gap.y * rest,
    width: now.width + gap.width * rest,
    height: now.height + gap.height * rest,
  };
}
