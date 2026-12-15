import { Image } from "expo-image";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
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
import { fasterProgress } from "../model/chat-motion-policy";
import { CHAT_SCALE, CHAT_SPRING, SEND_FILL_MS, SEND_SHARPEN_MS, SEND_SOFT_OPACITY } from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";
import {
  BUBBLE_PADDING_X,
  BUBBLE_PADDING_Y,
  bubbleWordsOpacity,
  closeFlight,
  composerFrame,
  composerWordsOpacity,
  composerWrap,
  flightBox,
  flightGap,
  flightLanded,
  flightOpen,
  flightsOutside,
  type GhostFrame,
  type GhostLines,
  NO_FLIGHTS,
  type OpenFlight,
  openFlight,
  revealedWith,
  SEND_WORDS,
  sendGhostHidden,
  sendWordsShift,
  sendWordsStep,
  WRAP_DIFFERS,
  WRAP_SAME,
} from "../model/send-ghost-policy";
import { ChatMotionTuningContext } from "./chat-motion-tuning";
import { CHAT_FIELD_LINE_BREAK } from "./chat-text-styles";
import { type ListFrame, placeInList } from "./list-frame";

// A sent message leaves the composer as a ghost of its own text: the text block takes the bubble
// colour where it stands, spanning from the text to the composer's far edge, then rises into its
// row, narrowing to the right-aligned bubble on the same curve as the list push. The real row stays hidden until the ghost covers it exactly.
// A ghost is always gone this soon after the send, wherever its flight stands.
const GHOST_TIMEOUT_MS = 1000;
// A ghost that can't find its row by then gives way to the row at once.
const GHOST_FIND_MS = 150;
// A ghost waits this many frames for the list push, so both start on the same frame.
const PUSH_WAIT_FRAMES = 4;
// A move of the row inside the list this late in the flight is taken as it comes.
const ABSORB_REST = 0.02;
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
const CAPTURE_FRESH_MS = 500;
// A send made while the agent works goes to the queue first. Its ghost takes the bubble colour where it
// stands and waits this long for the agent to take the message in: if its row comes by then, the ghost
// flies to it as any send does. If not, it fades up into the queue card that shows it instead.
export const QUEUE_WAIT_MS = 600;
const QUEUE_FADE_MS = 200;
const QUEUE_FADE_RISE = 8;
const QUEUE_FADE_SCALE = 0.96;

type WindowFrame = { pageX: number; pageY: number; width: number; height: number };

export type GhostText = GhostLines & { color: ColorValue };

type GhostOrigin = { frame: GhostFrame; fieldWidth: number; scroll: number };

export type GhostFill = { className: string; style: ComponentProps<typeof Animated.View>["style"] };

type GhostBubble = { id: string; children: ReactNode };

type Flight = {
  id: string;
  serial: number;
  text: GhostText | null;
  image: string | null;
  origin: GhostOrigin;
  fill: GhostFill;
  targetRef: AnimatedRef<ViewInstance>;
  bubble: GhostBubble | null;
  // How long the ghost waits over the composer for its row: a queued send waits longer than a send.
  wait: number;
  queued: boolean;
};

const NO_FILL: GhostFill = { className: "bg-control/60", style: undefined };

function wrapName(wraps: number) {
  return wraps === WRAP_SAME ? "same" : wraps === WRAP_DIFFERS ? "differs" : "unknown";
}

function logLanding(wraps: number, swapped: boolean, ms: number, found: boolean) {
  diag("chat.ghost.land", { wrap: wrapName(wraps), swapped, ms, found });
}

function logSwap(wraps: number, percent: number, widthLeft: number, ms: number) {
  diag("chat.ghost.swap", { wrap: wrapName(wraps), percent, widthLeft, ms });
}

function frameInRoot(frame: WindowFrame, root: WindowFrame): GhostFrame {
  "worklet";
  return { x: frame.pageX - root.pageX, y: frame.pageY - root.pageY, width: frame.width, height: frame.height };
}

export function useSendGhost(
  moving: SharedValue<boolean>,
  cardRef: AnimatedRef<ViewInstance>,
  list: ListFrame,
  room: string,
) {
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
  const book = useRef(NO_FLIGHTS);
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
        const next = revealedWith(shown, [id], MAX_REVEALED);
        if (next !== shown) revealed.set(next);
      });
    },
    [revealed],
  );

  // Takes down the flights that are still the ones open. A timer or a landing left by an earlier flight
  // finds its serial gone and closes nothing, so it can't end a later send.
  const close = useCallback(
    (done: readonly Pick<OpenFlight, "id" | "serial">[]) => {
      const gone: string[] = [];
      for (const { id, serial } of done) {
        const next = closeFlight(book.current, id, serial);
        if (next === book.current) continue;
        book.current = next;
        const timer = timers.current.get(id);
        if (timer !== undefined) clearTimeout(timer);
        timers.current.delete(id);
        leaveComposer(id);
        gone.push(id);
      }
      if (gone.length) setFlights((current) => current.filter((flight) => !gone.includes(flight.id)));
    },
    [leaveComposer],
  );

  // Gives these sends to their rows. The row and its ghost both read `revealed`, so one shows and the
  // other goes in the same frame. The flights close after that, so a row that is not there yet, or is
  // off screen, is not left hidden when it comes.
  const handOver = useCallback(
    (done: readonly OpenFlight[]) => {
      if (!done.length) return;
      const ids = done.map((flight) => flight.id);
      scheduleOnUI(() => {
        "worklet";
        const shown = revealed.get();
        const next = revealedWith(shown, ids, MAX_REVEALED);
        if (next !== shown) revealed.set(next);
        scheduleOnRN(close, done);
      });
    },
    [close, revealed],
  );

  // Called when the ghost has landed: its row already shows.
  const finish = useCallback((id: string, serial: number) => close([{ id, serial }]), [close]);

  // A photo's flight stays over its row while it hands over.
  const finishAfter = useCallback(
    (id: string, serial: number, delay: number) => {
      if (!flightOpen(book.current, id, serial)) return;
      const timer = timers.current.get(id);
      if (timer !== undefined) clearTimeout(timer);
      timers.current.set(
        id,
        setTimeout(() => finish(id, serial), delay),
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
      const shown = {
        visibleLines: text.visibleLines,
        textWidth: text.textWidth,
        lineHeight: text.lineHeight,
        textTop: text.textTop,
      };
      const origin = runOnUISync(() => {
        "worklet";
        const root = measure(rootRef);
        const field = measure(fieldRef);
        const card = measure(cardRef);
        if (!root || !field || !card || field.width <= 0) return null;
        return {
          frame: composerFrame(frameInRoot(field, root), frameInRoot(card, root).x + card.width, shown),
          fieldWidth: field.width,
          scroll: inputScroll.get(),
        };
      });
      captured.current = origin ? { text, image: null, origin, at: Date.now() } : null;
      diag("chat.ghost.capture", {
        lines: text.lines,
        shown: shown.visibleLines,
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
  // Returns whether a ghost flies for the send.
  const start = useCallback(
    (id: string, queued = false): boolean => {
      // A capture belongs to the send that follows it at once. One left by a send that was turned down
      // is not flown by a later send.
      const held = captured.current;
      const sent = held && Date.now() - held.at <= CAPTURE_FRESH_MS ? held : null;
      captured.current = null;
      const opened = openFlight(book.current, id, room, slots.length);
      const taken = sent ? opened.flight : null;
      const targetRef = taken ? slots[taken.slot] : undefined;
      if (!sent || !taken || !targetRef) {
        reveal(id);
        return false;
      }
      book.current = opened.book;
      // A send that flies again under its id leaves the timer of its earlier flight behind.
      const stale = timers.current.get(id);
      if (stale !== undefined) clearTimeout(stale);
      overComposer.current.add(id);
      setCaretHidden(true);
      const flight: Flight = {
        id,
        serial: taken.serial,
        text: sent.text,
        image: sent.image,
        origin: sent.origin,
        fill: fill.current,
        targetRef,
        bubble: null,
        wait: queued ? QUEUE_WAIT_MS : GHOST_FIND_MS,
        queued,
      };
      setFlights((current) => [...current.filter((f) => f.id !== id), flight]);
      timers.current.set(
        id,
        setTimeout(() => handOver([taken]), GHOST_TIMEOUT_MS + flight.wait),
      );
      if (queued) diag("chat.ghost.queued", { wait: flight.wait });
      return true;
    },
    [handOver, reveal, room, slots],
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
      const open = book.current.open.find((flight) => flight.id === id);
      return open ? slots[open.slot] : undefined;
    },
    [slots],
  );

  // The list keeps the colour of a sent bubble here, so a ghost has it from its first frame.
  const setFill = useCallback((next: GhostFill) => {
    fill.current = next;
  }, []);

  // A touch on the list, or the chat leaving the screen: each ghost in the air gives way to its own row.
  // A send that starts afterwards flies as usual.
  const handOff = useCallback(() => handOver(book.current.open), [handOver]);

  // A ghost has no row to land on once the list shows another room.
  useLayoutEffect(() => {
    handOver(flightsOutside(book.current, room));
  }, [handOver, room]);

  useEffect(() => {
    const pending = timers.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      pending.clear();
    };
  }, []);

  const ids = useMemo(() => flights.map((flight) => flight.id), [flights]);
  const context = useMemo(
    () => ({ ids, revealed, register, targetFor, setFill, handOff }),
    [ids, revealed, register, targetFor, setFill, handOff],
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
    cancelAll: handOff,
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
        <FlyingGhost key={flight.serial} ghost={ghost} flight={flight} />
      ))}
    </Animated.View>
  );
}

function FlyingGhost({
  ghost: { rootRef, cardRef, list, revealed, moving, finish, finishAfter, leaveComposer },
  flight: { id, serial, text, image, origin, fill, targetRef, bubble, wait, queued },
}: {
  ghost: SendGhost;
  flight: Flight;
}) {
  const elapsed = useSharedValue(-1);
  const startedAt = useSharedValue(-1);
  const progress = useSharedValue(0);
  // The width's own progress: the place's, unless the lab tries a faster width.
  const widthProgress = useSharedValue(0);
  const widthOmega = useContext(ChatMotionTuningContext).ghostWidthOmega;
  const waited = useSharedValue(0);
  // When a queued ghost that found no row started to fade into the queue card.
  const fadedAt = useSharedValue(-1);
  // How far the ghost starts from its row. The gap closes on the push curve while the ghost rides
  // the row, so it moves with the list and ends on the row exactly.
  const gap = useSharedValue<GhostFrame | null>(null);
  // The row where the list keeps it, and where it is on screen.
  const placed = useSharedValue<GhostFrame | null>(null);
  const row = useSharedValue<GhostFrame | null>(null);
  const landed = useSharedValue(false);
  const left = useSharedValue(false);
  const hasBubble = useSharedValue(false);
  // Which copy of the words shows: the composer's, or the bubble's once it has taken over for good.
  const words = useSharedValue(SEND_WORDS);
  const composer = useMemo(() => (text ? composerWrap(text) : null), [text]);
  useLayoutEffect(() => {
    if (bubble) hasBubble.set(true);
  }, [bubble, hasBubble]);
  useFrameCallback(({ timeSincePreviousFrame }) => {
    "worklet";
    // A row that already shows, after a touch or the timeout, has taken this ghost's place.
    if (landed.get() || sendGhostHidden(revealed.get(), id)) return;
    const step = Math.min(timeSincePreviousFrame ?? 16, 17);
    elapsed.set(elapsed.get() < 0 ? 0 : elapsed.get() + step);
    const root = measure(rootRef);
    const target = measure(targetRef);
    const place = root && target && target.width > 0 && target.height > 0 ? placeInList(list, target) : null;
    const closing = gap.get();
    if (composer) {
      const said = words.get();
      const size = target && place ? { width: target.width, height: target.height } : null;
      const flown = closing ? progress.get() : 0;
      const widthLeft = closing ? closing.width * (1 - flown) : size ? origin.frame.width - size.width : 0;
      const next = sendWordsStep(said, composer, {
        row: size,
        ready: hasBubble.get(),
        fade: step / SEND_SHARPEN_MS,
        progress: flown,
        widthLeft,
      });
      if (next !== said) words.set(next);
      if (next.swapped && !said.swapped)
        scheduleOnRN(logSwap, next.wrap, Math.round(flown * 100), Math.round(widthLeft), Math.round(elapsed.get()));
    }
    if (!root || !target || !place) {
      // A row drawn some other way never takes the ghost's ref. It shows at once instead of under a
      // ghost that stands still over the composer.
      if (!gap.get() && elapsed.get() >= wait) {
        if (queued && !image) {
          if (fadedAt.get() < 0) fadedAt.set(elapsed.get());
          if (elapsed.get() - fadedAt.get() < QUEUE_FADE_MS) return;
        }
        landed.set(true);
        revealed.set(revealedWith(revealed.get(), [id], MAX_REVEALED));
        scheduleOnRN(finish, id, serial);
        scheduleOnRN(logLanding, words.get().wrap, words.get().swapped, Math.round(elapsed.get()), false);
      }
      return;
    }
    const now = {
      x: target.pageX - root.pageX,
      y: place.pageY - root.pageY,
      width: target.width,
      height: target.height,
    };
    const inList = { x: now.x, y: place.contentY, width: now.width, height: now.height };
    const was = placed.get();
    placed.set(inList);
    row.set(now);
    if (!closing) {
      waited.set(waited.get() + 1);
      if (!moving.get() && waited.get() < PUSH_WAIT_FRAMES) return;
      gap.set(flightGap(origin.frame, now));
      startedAt.set(elapsed.get());
      progress.set(withChatSpring(1, CHAT_SPRING.push));
      return;
    }
    const p = progress.get();
    const pw = fasterProgress(widthOmega, (elapsed.get() - startedAt.get()) / 1000, p);
    widthProgress.set(pw);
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
      const box = flightBox(now, gap.get() ?? closing, p, pw);
      if (card && box.y + box.height <= card.pageY - root.pageY) {
        left.set(true);
        scheduleOnRN(leaveComposer, id);
      }
    }
    if (!flightLanded(flightBox(now, gap.get() ?? closing, p, pw), now, p)) return;
    landed.set(true);
    revealed.set(revealedWith(revealed.get(), [id], MAX_REVEALED));
    scheduleOnRN(logLanding, words.get().wrap, words.get().swapped, Math.round(elapsed.get()), true);
    if (image) scheduleOnRN(finishAfter, id, serial, SEND_SHARPEN_MS);
    else scheduleOnRN(finish, id, serial);
  });
  // A tall ghost squashes by no more than a one-line one does. A photo keeps its shape.
  const squashFrom = text
    ? 1 - (1 - CHAT_SCALE.sendSoftFrom) * Math.min(1, (text.lineHeight + BUBBLE_PADDING_Y * 2) / origin.frame.height)
    : 1;
  const photoStyle = useAnimatedStyle(() => {
    const closing = gap.get();
    const now = row.get();
    const box = closing && now ? flightBox(now, closing, progress.get()) : origin.frame;
    // A landed photo crossfades into its row. One that gave way to its row in the air goes at once.
    const gone = !landed.get() && sendGhostHidden(revealed.get(), id);
    return {
      opacity: landed.get() ? withTiming(0, { duration: SEND_SHARPEN_MS, easing: SHARPEN }) : gone ? 0 : 1,
      left: box.x,
      top: box.y,
      width: box.width,
      height: box.height,
      borderRadius: TILE_RADIUS + (PHOTO_RADIUS - TILE_RADIUS) * Math.min(1, progress.get()),
    };
  });
  const frameStyle = useAnimatedStyle(() => {
    // The ghost is on screen exactly while its row is hidden: both read the same list.
    if (sendGhostHidden(revealed.get(), id)) return { opacity: 0 };
    const closing = gap.get();
    const now = row.get();
    const box = closing && now ? flightBox(now, closing, progress.get(), widthProgress.get()) : origin.frame;
    const since = startedAt.get() < 0 ? 0 : elapsed.get() - startedAt.get();
    const soft = SHARPEN(Math.min(1, since / SEND_SHARPEN_MS));
    const fade = fadedAt.get() < 0 ? 0 : SHARPEN(Math.min(1, (elapsed.get() - fadedAt.get()) / QUEUE_FADE_MS));
    return {
      opacity: (SEND_TEXT_STEADY ? 1 : SEND_SOFT_OPACITY + (1 - SEND_SOFT_OPACITY) * soft) * (1 - fade),
      left: box.x,
      top: box.y,
      width: box.width,
      height: box.height,
      transform: [
        { translateY: -QUEUE_FADE_RISE * fade },
        { scale: 1 - (1 - QUEUE_FADE_SCALE) * fade },
        { scaleY: squashFrom + (1 - squashFrom) * soft },
      ],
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
  // Text the bubble surely wraps the same crossfades in place, however many lines it has. Any other
  // would show two layouts at once, so the bubble's lines replace the composer's in one frame, late in the
  // flight and only once. Lines the composer had scrolled slide to their place in the bubble as it opens,
  // and both copies slide together.
  const composerTextStyle = useAnimatedStyle(() => ({
    opacity: composerWordsOpacity(words.get()),
    width: origin.fieldWidth,
    transform: [{ translateY: sendWordsShift(origin.scroll, progress.get()) }],
  }));
  const bubbleTextStyle = useAnimatedStyle(() => ({
    opacity: bubbleWordsOpacity(words.get()),
    width: row.get()?.width ?? origin.frame.width,
    transform: [{ translateY: sendWordsShift(origin.scroll, progress.get()) }],
  }));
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
          <Text
            className="font-sans"
            lineBreakStrategyIOS={CHAT_FIELD_LINE_BREAK}
            style={{ fontSize: 16, lineHeight: 22, color: text.color }}
          >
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
