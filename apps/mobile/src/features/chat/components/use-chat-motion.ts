import type { LegendListRef } from "@legendapp/list/react-native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Keyboard, type LayoutChangeEvent, type NativeScrollEvent, type ScrollView } from "react-native";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  scrollTo,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN, scheduleOnUI } from "react-native-worklets";
import { perfMarks } from "@/features/screen-metrics/perf-marks";
import { clearChartTooltips } from "@/shared/components/chart-view";
import { diag } from "@/shared/lib/diag-log";
import { useReducedMotion } from "@/shared/lib/motion";
import { isAndroid } from "@/shared/lib/platform";
import {
  arrivalAllowance,
  arrivalOverflow,
  arrivalStop,
  END_SLACK,
  type EndNotice,
  endDistance,
  endNotice,
  endNoticeStands,
  heldStopAgain,
  latestButtonVisible,
  openLanding,
  readingCandidates,
  stopHidesEnd,
  stopHolds,
  stopWithLead,
} from "../model/chat-arrival-policy";
import { type ArrivalRecheck, arrivalRecheckStep } from "../model/chat-arrival-recheck";
import {
  ARRIVAL_MEASURE_FRAMES,
  type ArrivalPass,
  arrivalCandidates,
  arrivalStays,
  createArrivalRetry,
} from "../model/chat-arrival-retry";
import { insetOwned } from "../model/chat-inset-policy";
import { chatContentIsVisible } from "../model/chat-layout";
import {
  createMotionQueue,
  keyboardRideOffset,
  libraryFollowsEnd,
  libraryFollowsFrame,
  liftFreeze,
  type MotionRequest,
  mergeMotion,
  motionDriver,
  motionTarget,
} from "../model/chat-motion-policy";
import {
  CHAT_EASE_IN_OUT,
  CHAT_EASE_OUT,
  CHAT_MOTION,
  CHAT_SPRING,
  LATEST_HIDE_DISTANCE,
  LATEST_SHOW_DISTANCE,
} from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";
import { listReleases, touchInterrupt, touchRedraws } from "../model/chat-touch-policy";
import { tapResume } from "../model/send-ghost-policy";

export const CHAT_ROW_GAP = 10;
export const CHAT_FOCUS_GAP = 12;
const FOCUS_PLACE_ATTEMPTS = 6;
const FOCUS_PLACE_TOLERANCE = 1;

function keyboardObstruction(dismissed: boolean, height: number, keyboardOffset: number): number {
  "worklet";
  return dismissed ? 0 : Math.max(0, height - keyboardOffset);
}

function afterLayout(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}
const ANDROID_PLACE_FRAMES = 2;
const ANDROID_PLACE_TIMEOUT_MS = 250;
const OPENING_FOLLOW_MS = 600;
const LANDED_DISTANCE = 2;
// Frames the content height must hold still before a chat shows.
const STEADY_FRAMES = 2;
const LANDING_FALLBACK_MS = 1000;
// A cached chat waits this long for the server history before it shows, so rows that arrive
// right after opening do not push a visible list.
const CATCH_UP_WAIT_MS = 800;
const SEND_SETTLE_FALLBACK_MS = 1000;
// Content that grows this soon after a send, such as the thinking row joining, moves on the send
// curve; later growth, such as a streaming reply, follows on the short one.
const SEND_GROWTH_MS = 700;
// The thinking row joins after a send once the push has covered about 95% of its way, and well
// inside SEND_GROWTH_MS, so its own push runs on the same curve.
const THINKING_JOIN_MS = 300;
// How long the growth of a reply that replaces the thinking row stays on the push curve.
const REPLY_UNFOLD_MS = 450;
// After a send, the keyboard swaps its suggestion bar for the empty field's one. For this long the
// list's own keyboard and composer corrections stay off, and the push owns the offset.
const SEND_LIFT_HOLD_MS = 1200;
// A composer that changes height by more than this in one layout, such as a card above it coming or
// going, moves the list's end on the push curve. Smaller steps, such as the frames of the composer's own
// resize, follow on the short curve.
const COMPOSER_STEP = 12;
// The composer counts as resizing until it has kept its height this long.
const COMPOSER_SETTLE_MS = 300;
// A stop holds growth until the server ends the turn; past this the hold lets go anyway.
const STOP_HOLD_MAX_MS = 4000;
// The composer's shape curve (chat-composer), which a growth it tells ahead of time runs on.
const COMPOSER_GROW_EASING = Easing.bezier(0.23, 1, 0.32, 1);
// A window of older rows has no latest rows below it, so going to the latest swaps the whole list.
// The old rows slide up this far as they fade, and the latest rise from as far below on the push
// curve, so the swap reads as moving down the conversation instead of a cut.
const LATEST_SWAP_SHIFT = 40;
const LATEST_SWAP_OUT_MS = 150;
const LATEST_SWAP_IN_MS = 200;
// The old rows come back if the latest ones have not arrived by then.
const LATEST_SWAP_GIVE_UP_MS = 3000;
// Diagnostics: a one-frame move of the list this far is logged with what made it, and the frames
// before a jump go with it.
const SNAP_REPORT = 8;
const JUMP_REPORT = 20;
const JUMP_TRAIL = 6;
// An arrival held for one more look keeps the way to run its frames again.
type HeldArrival = ArrivalPass & { again: () => void };

// The duet's list move: CSS ease over about 400ms, read from its recording.
const DUET_MOVE = { duration: 400, easing: Easing.bezier(0.25, 0.1, 0.25, 1), reduceMotion: ReduceMotion.Never };

export function useChatMotion(
  header: number,
  keyboardOffset: number,
  ready: boolean,
  hasRows: boolean,
  lastUserId: string | null,
  requiredInputId: string | null = null,
  holdOpening = false,
  catchingUp = false,
  // The lab duet: the list moves for a send or a reply on the duet's ease curve, over its 400ms.
  easedMoves = false,
) {
  const listRef = useRef<LegendListRef>(null);
  const reducedMotion = useReducedMotion();
  const keyboardHeight = useSharedValue(0);
  const keyboardProgress = useSharedValue(0);
  const keyboardDismissed = useSharedValue(false);
  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        cancelAnimation(keyboardHeight);
        cancelAnimation(keyboardProgress);
        if (event.height > 0) {
          keyboardDismissed.set(false);
        } else if (event.duration <= 0) {
          keyboardDismissed.set(true);
          keyboardHeight.set(0);
          keyboardProgress.set(0);
        }
        // A closing keyboard is followed frame by frame in onMove, like the list, so the composer
        // rides down with the chat instead of on a curve of its own.
      },
      onMove: (event) => {
        "worklet";
        if (keyboardDismissed.get()) return;
        keyboardHeight.set(event.progress === 0 ? 0 : event.height);
        keyboardProgress.set(event.progress);
      },
      onInteractive: (event) => {
        "worklet";
        if (keyboardDismissed.get()) return;
        keyboardHeight.set(event.progress === 0 ? 0 : event.height);
        keyboardProgress.set(event.progress);
      },
      onEnd: (event) => {
        "worklet";
        if (event.height <= 0 || event.progress === 0) {
          keyboardDismissed.set(true);
          keyboardHeight.set(0);
          keyboardProgress.set(0);
        } else if (!keyboardDismissed.get()) {
          keyboardHeight.set(event.height);
          keyboardProgress.set(event.progress);
        }
      },
    },
    [keyboardHeight, keyboardProgress, keyboardDismissed],
  );
  const composerStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -Math.max(0, keyboardHeight.get() - keyboardOffset) }],
  }));
  const composerHeight = useSharedValue(0);
  // The room the list keeps under its end for the composer. A step in the composer's height reaches
  // it on the push curve, and the composer's own resize on the short one, so the list moves with it
  // instead of jumping by the step.
  const insetHeight = useSharedValue(0);
  const insetMoving = useSharedValue(false);
  const insetPushing = useSharedValue(false);
  const composerResizing = useSharedValue(false);
  const viewport = useSharedValue(0);
  const content = useSharedValue(0);
  const scrollOffset = useSharedValue(0);
  const dragging = useSharedValue(false);
  const atEnd = useSharedValue(false);
  const lowestOffset = useSharedValue(0);
  const scrolledUp = useSharedValue(false);

  const revealed = useSharedValue(false);

  const [atLatest, setAtLatest] = useState(false);
  const [atScrollEnd, setAtScrollEnd] = useState(false);
  const batchOverflow = useSharedValue(false);
  // Whether the list stopped at the first line of what arrived. batchOverflow is its UI-thread copy.
  // Until the real end is reached, or the list follows it again, the end is read without slack.
  const stoppedAtFirst = useRef(false);
  // Where the list was held at that first line, so it can be held there again as rows are measured.
  const heldStop = useRef<number | null>(null);
  const setStopped = useCallback(
    (stopped: boolean) => {
      stoppedAtFirst.current = stopped;
      if (!stopped) heldStop.current = null;
      batchOverflow.set(stopped);
    },
    [batchOverflow],
  );
  const farFromLatestNow = useSharedValue(false);
  const [farFromLatest, setFarFromLatest] = useState(false);
  const [sendLanding, setSendLanding] = useState(false);
  const landingSend = useRef(0);
  const landedSend = useRef(0);

  const atLatestNow = useRef(false);
  const [userScrolled, setUserScrolled] = useState(false);
  const [historyVisible, setHistoryVisible] = useState(false);
  // Rows above the screen are drawn before the reveal, so their first measure moves a hidden list.
  const [drawWide, setDrawWide] = useState(false);

  const [sendSettling, setSendSettling] = useState(false);
  const [glideReach, setGlideReach] = useState(0);
  // A new thinking row waits for the sent message to land, then joins in the same push.
  const [thinkingHeld, setThinkingHeld] = useState(false);
  const pending = useRef<{ baseline: string | null } | null>(null);
  // Where the list was, and whether it followed the end, when the finger came down.
  const dragFrom = useRef<{ offset: number; following: boolean } | null>(null);
  const followLatest = useRef(true);
  // From the moment the person sends, the list stays on the real end wherever the send came from:
  // through the send, the thinking row and a reply that arrives and grows. No reading of "near the
  // end" lets it go; only the person's own drag up does.
  const sendPinned = useRef(false);
  // The UI-thread copy of followLatest: while the list follows the end, the latest button stays away.
  const following = useSharedValue(true);
  const [followingEnd, setFollowingEnd] = useState(true);
  const setFollowing = useCallback(
    (follow: boolean) => {
      followLatest.current = follow;
      following.set(follow);
      setFollowingEnd(follow);
    },
    [following],
  );
  const [latestGeneration, setLatestGeneration] = useState(0);

  const arrivalFrame = useRef<number | null>(null);
  // The rows reading may start from while replies arrive and grow, in order. The list follows the end
  // only until what came since the first of them is taller than the room.
  const readGuard = useRef<readonly string[]>([]);
  const readLead = useRef<string | null>(null);
  // The guard the person left behind by going to the latest message: it no longer stops the list.
  const guardReleased = useRef<readonly string[]>([]);
  // An arrival that stopped on rows not yet measured is read once more when they are.
  const arrivalRecheck = useRef<ArrivalRecheck | null>(null);
  const arrivalRecheckFrame = useRef<number | null>(null);
  // An arrival whose first row the list never had is another case: it is held here, with the way to
  // run its frames again, for one more look when the rows or the layout change.
  const [arrivalRetry] = useState(() => createArrivalRetry<HeldArrival>());
  // Counts the rooms this list has shown, so a held arrival can't outlive its conversation.
  const roomSerial = useRef(0);

  const measurements = useRef({ viewport: 0, content: 0, composer: 0 });
  const [placedWithRows, setPlacedWithRows] = useState<boolean | null>(null);
  const listPlaced = !hasRows || placedWithRows === true;
  const shown = useRef(false);
  const [openingFollow, setOpeningFollow] = useState(!holdOpening);
  const [pinnedToLatest, setPinnedToLatest] = useState(false);
  const heldOpening = useRef(holdOpening);
  const [catchUpWaited, setCatchUpWaited] = useState(false);
  const catchUpStarted = useRef<number | null>(null);
  const current = useRef({ lastUserId });
  current.current = { lastUserId };

  const reachLatestFrame = useRef<number | null>(null);
  const reachEndFrame = useRef<number | null>(null);
  const updateAtLatest = useCallback((visible: boolean) => {
    if (reachLatestFrame.current !== null) cancelAnimationFrame(reachLatestFrame.current);
    reachLatestFrame.current = null;
    if (visible) {
      reachLatestFrame.current = requestAnimationFrame(() => {
        reachLatestFrame.current = null;
        atLatestNow.current = true;
        setAtLatest(true);
      });
      return;
    }
    // Leaving is trusted after a frame too, like arriving; a re-measure can flip it for one frame.
    reachLatestFrame.current = requestAnimationFrame(() => {
      reachLatestFrame.current = null;
      atLatestNow.current = false;
      setAtLatest(false);
    });
  }, []);
  const onListReady = useCallback((withRows: boolean) => {
    perfMarks.stage(withRows ? "list-ready" : "list-empty");
    setPlacedWithRows(withRows);
  }, []);
  useEffect(() => perfMarks.stage("mounted"), []);
  useEffect(() => {
    if (ready) perfMarks.stage("ready");
  }, [ready]);
  useEffect(() => {
    if (hasRows) perfMarks.stage("has-rows");
  }, [hasRows]);

  const reachScrollEnd = useCallback(
    (notice: EndNotice) => {
      // An end read before the list stopped at a first line is delivered a frame later. It doesn't
      // lift that stop: the rest of what arrived may be all of the slack it was read with.
      if (!endNoticeStands(notice, stopHolds(stoppedAtFirst.current, followLatest.current))) return;
      setStopped(false);
      setAtScrollEnd(true);
      if (landedSend.current === landingSend.current) setSendLanding(false);
    },
    [setStopped],
  );
  const updateAtScrollEnd = useCallback(
    (atEnd: EndNotice) => {
      if (reachEndFrame.current !== null) cancelAnimationFrame(reachEndFrame.current);
      reachEndFrame.current = null;
      if (atEnd !== "away") {
        // While rows are re-measured the content size can move a frame before the offset does,
        // which reads as the end for that one frame; only trust an arrival that holds.
        reachEndFrame.current = requestAnimationFrame(() => {
          reachEndFrame.current = null;
          reachScrollEnd(atEnd);
        });
        return;
      }
      reachEndFrame.current = requestAnimationFrame(() => {
        reachEndFrame.current = null;
        setAtScrollEnd(false);
      });
    },
    [reachScrollEnd],
  );
  const reveal = useCallback(() => {
    if (shown.current) return;
    shown.current = true;
    // The at-end reaction reports a frame after the reveal, so start from where the list
    // already sits; otherwise the latest button flashes on a chat that opened at its end.
    const state = listRef.current?.getState();
    const notice = state
      ? endNotice(state.distanceFromEnd, END_SLACK, stopHolds(stoppedAtFirst.current, followLatest.current))
      : "away";
    if (notice !== "away") reachScrollEnd(notice);
    revealed.set(true);
    setHistoryVisible(true);
  }, [revealed, reachScrollEnd]);
  useEffect(
    () => () => {
      if (reachLatestFrame.current !== null) cancelAnimationFrame(reachLatestFrame.current);
      if (reachEndFrame.current !== null) cancelAnimationFrame(reachEndFrame.current);
    },
    [],
  );

  // A send aims at where the list ends with the composer at its empty height, while it still shrinks
  // from the sent text, so the push is one move instead of aiming past the end and coming back.
  const composerEmpty = useRef(false);
  const emptyComposer = useRef(0);
  const sendComposer = useRef(0);
  const endOffset = useCallback(() => {
    const m = measurements.current;
    const composer = sendComposer.current > 0 ? Math.min(m.composer, sendComposer.current) : m.composer;
    return Math.max(
      0,
      m.content -
        m.viewport +
        composer +
        keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
    );
  }, [keyboardDismissed, keyboardHeight, keyboardOffset]);
  const bareEnd = useCallback(() => measurements.current.content - measurements.current.viewport, []);
  useEffect(() => {
    if (!listPlaced || !ready || shown.current || catchUpWaited) return;
    if (catchUpStarted.current === null) catchUpStarted.current = Date.now();
    const timer = setTimeout(() => setCatchUpWaited(true), CATCH_UP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [listPlaced, ready, catchUpWaited]);
  const waitingCatchUp = hasRows && catchingUp && !catchUpWaited;
  useLayoutEffect(() => {
    if (holdOpening) heldOpening.current = true;
    if (shown.current || !listPlaced || !ready || holdOpening || waitingCatchUp) return;
    if (!drawWide) {
      setDrawWide(true);
      return;
    }
    const waitStarted = catchUpStarted.current;
    if (waitStarted !== null && waitStarted > 0) {
      diag("chat.openingWait", { ms: Date.now() - waitStarted, capped: catchUpWaited && catchingUp });
      catchUpStarted.current = 0;
    }
    const held = heldOpening.current;
    heldOpening.current = false;
    const revealAtEnd = () => {
      const list = listRef.current;
      const scroll = list?.getState().scroll;
      const landing = scroll === undefined ? null : openLanding(scroll, endOffset(), false, END_SLACK, bareEnd());
      if (list && landing !== null) {
        diag("chat.openLanding", { unread: false, scroll: Math.round(scroll ?? 0), end: Math.round(landing) });
        void list.scrollToOffset({ offset: landing, animated: false });
      }
      reveal();
    };
    if (held) {
      void (listRef.current?.scrollToEnd({ animated: false }) ?? Promise.resolve()).then(reveal, reveal);
      return;
    }
    if (!hasRows) {
      reveal();
      return;
    }
    perfMarks.stage("landing");
    const started = Date.now();
    let lastContent = -1;
    let steadyFrames = 0;
    const landed = () => {
      const state = listRef.current?.getState();
      if (!state || Date.now() - started >= LANDING_FALLBACK_MS) return true;
      steadyFrames = state.contentLength === lastContent ? steadyFrames + 1 : 0;
      lastContent = state.contentLength;
      return steadyFrames >= STEADY_FRAMES && state.distanceFromEnd <= LANDED_DISTANCE;
    };
    if (landed()) {
      revealAtEnd();
      return;
    }
    let frame = requestAnimationFrame(function land() {
      if (shown.current) return;
      if (landed()) revealAtEnd();
      else frame = requestAnimationFrame(land);
    });
    return () => cancelAnimationFrame(frame);
  }, [
    listPlaced,
    ready,
    holdOpening,
    hasRows,
    reveal,
    waitingCatchUp,
    catchUpWaited,
    catchingUp,
    drawWide,
    endOffset,
    bareEnd,
  ]);
  useEffect(() => {
    if (historyVisible && hasRows) perfMarks.historyShown();
  }, [historyVisible, hasRows]);
  useEffect(() => {
    if (!sendSettling) return;
    const timer = setTimeout(() => {
      pending.current = null;
      setSendLanding(false);
      setSendSettling(false);
      setThinkingHeld(false);
    }, SEND_SETTLE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [sendSettling]);
  useEffect(() => {
    if (!isAndroid || shown.current || !hasRows || placedWithRows === true || !ready || holdOpening) return;
    const started = Date.now();
    let measuredFrames = 0;
    let frame = requestAnimationFrame(function place() {
      const list = listRef.current;
      const state = list?.getState();
      const last = state ? state.data.length - 1 : -1;
      if (state && last >= 0 && state.sizeAtIndex(last) > 0) measuredFrames += 1;
      if (list && (measuredFrames > ANDROID_PLACE_FRAMES || Date.now() - started >= ANDROID_PLACE_TIMEOUT_MS)) {
        void list.scrollToEnd({ animated: false }).then(() => setPlacedWithRows(true));
        return;
      }
      frame = requestAnimationFrame(place);
    });
    return () => cancelAnimationFrame(frame);
  }, [hasRows, placedWithRows, ready, holdOpening]);
  useEffect(() => {
    if (!openingFollow || !ready || catchingUp) return;
    const timer = setTimeout(() => setOpeningFollow(false), OPENING_FOLLOW_MS);
    return () => clearTimeout(timer);
  }, [openingFollow, ready, catchingUp]);
  useEffect(
    () => () => {
      if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
    },
    [],
  );

  const placeAfterLayout = useRef(() => {});
  const onViewportLayout = useCallback(
    (event: Pick<LayoutChangeEvent, "nativeEvent">) => {
      measurements.current.viewport = event.nativeEvent.layout.height;
      viewport.set(event.nativeEvent.layout.height);
      placeAfterLayout.current();
    },
    [viewport],
  );
  const releaseThinking = useCallback(() => setThinkingHeld(false), []);
  const thinkingJoin = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A single spring owns the offset while content grows. A retarget keeps its position and
  // velocity, so a second send continues the running push instead of starting a new curve.
  const scrollViewRef = useAnimatedRef<ScrollView>();
  const position = useSharedValue(0);
  const moving = useSharedValue(false);
  const interrupted = useSharedValue(false);
  // While the keyboard moves, the scroll view lifts the list on the keyboard's own curve. A push or
  // follow of ours would pull the list back to an end measured without the keyboard, so it waits
  // and catches up once the keyboard has settled.
  const keyboardMoving = useSharedValue(false);
  const heldByKeyboard = useSharedValue<MotionRequest | null>(null);
  const momentum = useSharedValue(false);
  const activeRequest = useSharedValue<MotionRequest | null>(null);
  // The finger on the list. Only follow-end is drawn from it, so it is a ref the render reads, and
  // the screen is drawn again only when follow-end changes with it.
  const touching = useRef(false);
  const [, drawTouch] = useState(0);
  const endFollow = (requiredInputId !== null && followingEnd) || (openingFollow && !holdOpening) || pinnedToLatest;
  const followsEnd = !touching.current && endFollow;
  const nativeEnd = useRef(followsEnd);
  nativeEnd.current = followsEnd;
  const libraryEnd = libraryFollowsEnd(followsEnd, !historyVisible || (openingFollow && !holdOpening));
  const engineEnd = useRef(false);
  engineEnd.current = followsEnd && !libraryEnd;
  // After the opening, a change of the list's own frame is the library's to follow while nothing of
  // ours moves the list. Content changes stay ours: a long reply stops at its first line, which the
  // library can't judge.
  const [springMoving, setSpringMoving] = useState(false);
  const libraryFrame = libraryFollowsFrame(
    followsEnd && !libraryEnd && historyVisible,
    springMoving || sendSettling || sendLanding,
  );
  const frameByLibrary = useRef(false);
  frameByLibrary.current = libraryFrame;
  const endFollowNow = useRef(endFollow);
  endFollowNow.current = endFollow;
  // When the finger last came down on the list.
  const touchedAt = useRef(0);
  const setTouch = useCallback((down: boolean) => {
    const was = touching.current;
    touching.current = down;
    if (down) touchedAt.current = Date.now();
    if (touchRedraws(was, down, endFollowNow.current)) drawTouch((drawn) => drawn + 1);
  }, []);
  const [queue] = useState(() => createMotionQueue(requestAnimationFrame, cancelAnimationFrame));
  const revision = useSharedValue(0);
  const serial = useSharedValue(0);
  const layoutRevision = useRef(0);
  const navigation = useRef(0);
  const invalidate = useCallback(() => {
    queue.invalidate();
    revision.set(queue.generation());
    layoutRevision.current += 1;
    heldByKeyboard.set(null);
    activeRequest.set(null);
    if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
    arrivalFrame.current = null;
    if (arrivalRecheckFrame.current !== null) cancelAnimationFrame(arrivalRecheckFrame.current);
    arrivalRecheckFrame.current = null;
    arrivalRecheck.current = null;
  }, [queue, revision, heldByKeyboard, activeRequest]);
  useLayoutEffect(
    () => () => {
      navigation.current += 1;
      invalidate();
      cancelAnimation(position);
      moving.set(false);
    },
    [invalidate, moving, position],
  );
  const getRevision = useCallback(
    () =>
      interrupted.get() ||
      dragging.get() ||
      momentum.get() ||
      moving.get() ||
      keyboardMoving.get() ||
      pending.current ||
      nativeEnd.current
        ? -1
        : layoutRevision.current,
    [interrupted, dragging, momentum, moving, keyboardMoving],
  );
  // While a push of ours runs, and for a moment after a send, the scroll view's own keyboard and
  // composer corrections are frozen: they start from where the list was a frame ago and pull it off
  // the push. A keyboard change in that time is followed here, frame by frame.
  const pushing = useSharedValue(false);
  const sendHold = useSharedValue(false);
  const keyboardRide = useSharedValue(false);
  const liftFrozen = useSharedValue(false);
  const rideFrom = useSharedValue({ offset: 0, obstruction: 0, target: 0 });
  // A follow spring also owns the offset when its target already includes the new composer height.
  // Freeze the native padding correction while they overlap.
  const insetHold = useSharedValue(false);
  useAnimatedReaction(
    () => ({
      moving: moving.get(),
      insetMoving: insetMoving.get(),
      inset: insetHeight.get(),
      target: composerHeight.get(),
      userOwns: interrupted.get() || dragging.get() || momentum.get(),
    }),
    (now) => {
      const previous = insetHold.get();
      const held = insetOwned(previous, now);
      if (held === previous) return;
      insetHold.set(held);
      scheduleOnRN(diag, "chat.insetHold", {
        held,
        moving: now.moving,
        userOwns: now.userOwns,
        inset: Math.round(now.inset),
        composer: Math.round(now.target),
        offset: Math.round(scrollOffset.get()),
      });
    },
  );
  useAnimatedReaction(
    () =>
      liftFreeze({
        moving: moving.get(),
        pushing: pushing.get(),
        sendHold: sendHold.get(),
        keyboardRide: keyboardRide.get(),
        insetHold: insetHold.get(),
      }),
    (frozen) => liftFrozen.set(frozen),
  );
  const growth = useRef(false);
  const sendUntil = useRef(0);
  // A stop the person asked for: the run's last rows (its failed step, its summary) come and go in a
  // moment, so the list holds still for them and goes once to where the end is when they have folded.
  const stopHold = useRef(false);
  const setComposerEmpty = useCallback((empty: boolean) => {
    composerEmpty.current = empty;
  }, []);
  const applyMotion = useCallback(
    (request: MotionRequest, epoch: number) => {
      const send = request.owner === "send";
      if (send) setSendLanding(false);
      if (!followLatest.current && request.owner !== "anchor") return;
      const target = motionTarget(request, endOffset(), scrollOffset.get());
      if (target === null) return;
      const native = engineEnd.current;
      scheduleOnUI(() => {
        "worklet";
        if (revision.get() !== epoch) return;
        const driver = motionDriver(
          interrupted.get() || dragging.get() || momentum.get(),
          keyboardMoving.get(),
          native,
          request.owner,
          moving.get(),
        );
        if (driver === "keyboard") {
          heldByKeyboard.set(mergeMotion(heldByKeyboard.get(), request));
          scheduleOnRN(diag, "chat.move.held", { target: Math.round(target), by: driver });
          return;
        }
        if (driver === "place") {
          // Diagnostics: a place moves the list in one frame, so a far one is a jump the person sees.
          if (Math.abs(target - scrollOffset.get()) >= SNAP_REPORT)
            scheduleOnRN(diag, "chat.place", {
              from: Math.round(scrollOffset.get()),
              to: Math.round(target),
              owner: request.owner,
              content: Math.round(content.get()),
            });
          scrollTo(scrollViewRef, 0, target, false);
          return;
        }
        if (driver !== "spring") return;
        const continuing = moving.get();
        if (!continuing) position.set(scrollOffset.get());
        const id = serial.get() + 1;
        serial.set(id);
        if (Math.abs(target - position.get()) < 0.5) {
          if (continuing) cancelAnimation(position);
          activeRequest.set(null);
          moving.set(false);
          return;
        }
        const push = request.push || (continuing && pushing.get());
        if (!continuing || request.push)
          scheduleOnRN(diag, "chat.move", {
            from: Math.round(position.get()),
            target: Math.round(target),
            spring: push ? "push" : "follow",
            continuing,
            send,
            owner: request.owner,
          });
        activeRequest.set(request);
        moving.set(true);
        pushing.set(push);
        liftFrozen.set(
          liftFreeze({
            moving: true,
            pushing: push,
            sendHold: sendHold.get(),
            keyboardRide: keyboardRide.get(),
            insetHold: insetHold.get(),
          }),
        );
        const settle = (finished?: boolean) => {
          "worklet";
          if (!finished || serial.get() !== id) return;
          activeRequest.set(null);
          moving.set(false);
          if (
            revision.get() === epoch &&
            !interrupted.get() &&
            !dragging.get() &&
            !momentum.get() &&
            !keyboardMoving.get()
          ) {
            // Diagnostics: the spring ended away from where the list is, so the last frame snaps.
            if (Math.abs(target - scrollOffset.get()) >= SNAP_REPORT)
              scheduleOnRN(diag, "chat.settleSnap", {
                from: Math.round(scrollOffset.get()),
                to: Math.round(target),
                owner: request.owner,
                content: Math.round(content.get()),
              });
            scrollTo(scrollViewRef, 0, target, false);
          }
        };
        position.set(
          easedMoves && !reducedMotion
            ? withTiming(target, DUET_MOVE, settle)
            : withChatSpring(target, push ? CHAT_SPRING.push : CHAT_SPRING.follow, reducedMotion, settle),
        );
      });
    },
    [
      endOffset,
      scrollOffset,
      revision,
      interrupted,
      dragging,
      momentum,
      keyboardMoving,
      heldByKeyboard,
      activeRequest,
      moving,
      position,
      serial,
      pushing,
      liftFrozen,
      sendHold,
      keyboardRide,
      insetHold,
      reducedMotion,
      scrollViewRef,
      easedMoves,
      content,
    ],
  );
  const moveTo = useCallback(
    (request: MotionRequest) => {
      layoutRevision.current += 1;
      queue.request(request, applyMotion);
    },
    [queue, applyMotion],
  );
  placeAfterLayout.current = () => {
    if (shown.current && !pending.current && engineEnd.current && !frameByLibrary.current)
      moveTo({ owner: "resize", push: false });
  };
  useAnimatedReaction(
    () => moving.get(),
    (now, before) => {
      if (now !== before) scheduleOnRN(setSpringMoving, now);
    },
  );
  useEffect(() => {
    if (historyVisible) diag("chat.endOwner", { frame: libraryFrame ? "library" : "ours" });
  }, [libraryFrame, historyVisible]);
  useAnimatedReaction(
    () =>
      moving.get() && !interrupted.get() && !dragging.get() && !momentum.get() && !keyboardMoving.get()
        ? position.get()
        : null,
    (y) => {
      if (y !== null) scrollTo(scrollViewRef, 0, y, false);
    },
  );
  // The queue generation of an open that still places its row, or null.
  const placing = useRef<number | null>(null);
  const interrupt = useCallback(
    (tap = false) => {
      const ends = touchInterrupt(tap, interrupted.get(), placing.current === queue.generation());
      if (ends.navigation) navigation.current += 1;
      if (tap) {
        if (ends.invalidate) invalidate();
        layoutRevision.current += 1;
        queue.pause(heldByKeyboard.get() ?? activeRequest.get());
        heldByKeyboard.set(null);
        activeRequest.set(null);
      } else invalidate();
      interrupted.set(true);
      keyboardRide.set(false);
      if (ends.scroll) listRef.current?.cancelScroll();
      cancelAnimation(position);
      moving.set(false);
    },
    [invalidate, interrupted, keyboardRide, moving, position, queue, heldByKeyboard, activeRequest],
  );
  const resumeAfterTap = useRef(false);
  // Brings back the rows a go to the latest messages faded out. The swap is declared below.
  const swapOnTouch = useRef(() => {});
  const touchStart = useCallback(() => {
    // With chat.drag, tells in what order a touch starts, is cancelled or ends and a drag begins.
    // follows is whether follow-end is on apart from the touch.
    diag("chat.touch", {
      phase: "start",
      dragging: dragging.get(),
      momentum: momentum.get(),
      follows: endFollowNow.current,
    });
    resumeAfterTap.current =
      followLatest.current && (moving.get() || heldByKeyboard.get() !== null || sendPinned.current);
    setSendLanding(false);
    if (!touching.current) swapOnTouch.current();
    setTouch(true);
    momentum.set(false);
    interrupt(true);
  }, [interrupt, setTouch, dragging, momentum, moving, heldByKeyboard]);
  const resumeTouch = useCallback(() => {
    interrupted.set(false);
    setTouch(false);
  }, [interrupted, setTouch]);
  const touchEnd = useCallback(
    (cancelled = false) => {
      diag("chat.touch", {
        phase: cancelled ? "cancel" : "end",
        dragging: dragging.get(),
        momentum: momentum.get(),
        follows: endFollowNow.current,
      });
      // An open that still places its row keeps the list held, and lets go when the row is placed.
      if (listReleases(false, placing.current === queue.generation())) resumeTouch();
      else setTouch(false);
      const next = tapResume(
        queue.resume(),
        resumeAfterTap.current,
        dragging.get() || momentum.get(),
        followLatest.current,
        pending.current !== null,
      );
      if (next) moveTo(next);
      resumeAfterTap.current = false;
    },
    [resumeTouch, setTouch, dragging, momentum, moveTo, queue],
  );
  const touchCancel = useCallback(() => touchEnd(true), [touchEnd]);
  const previousInputId = useRef(requiredInputId);
  useLayoutEffect(() => {
    const changed = previousInputId.current !== requiredInputId;
    previousInputId.current = requiredInputId;
    if (changed && requiredInputId && followLatest.current && shown.current && !pending.current)
      moveTo({ owner: "latest", push: true });
  }, [requiredInputId, moveTo]);
  // A keyboard that shows at once as a picker closes, or a composer that grows by the picked file then,
  // moves nothing on its own, and the scroll view does not always take the change either. A list that
  // follows the end goes there once things rest, if it is not there already.
  const catchUpToEnd = useCallback(
    (reason: string) => {
      if (!shown.current || pending.current || !followLatest.current) return;
      if (moving.get() || dragging.get() || momentum.get() || interrupted.get()) return;
      const end = endOffset();
      const offset = scrollOffset.get();
      if (Math.abs(end - offset) < 1) return;
      diag("chat.catchUp", { reason, offset: Math.round(offset), end: Math.round(end) });
      moveTo({ owner: "resize", push: false });
    },
    [moving, dragging, momentum, interrupted, endOffset, scrollOffset, moveTo],
  );
  const catchUpAfterKeyboard = useCallback(
    (epoch: number, held: MotionRequest | null, rode: boolean) => {
      if (queue.generation() !== epoch || !shown.current || pending.current) return;
      if (!held && !rode) return catchUpToEnd("keyboard");
      if (held?.owner === "anchor" || followLatest.current) moveTo(held ?? { owner: "resize", push: false });
    },
    [queue, moveTo, catchUpToEnd],
  );
  const finishKeyboard = useCallback(() => {
    "worklet";
    const rode = keyboardRide.get();
    keyboardRide.set(false);
    // A keyboard that shows at once started nothing here, so only its end is seen.
    const held = keyboardMoving.get() ? heldByKeyboard.get() : null;
    keyboardMoving.set(false);
    heldByKeyboard.set(null);
    if (interrupted.get() || dragging.get() || momentum.get()) return;
    scheduleOnRN(catchUpAfterKeyboard, revision.get(), held, rode);
  }, [keyboardRide, keyboardMoving, heldByKeyboard, interrupted, dragging, momentum, catchUpAfterKeyboard, revision]);
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidHide", () => {
      scheduleOnUI(() => {
        "worklet";
        keyboardDismissed.set(true);
        keyboardHeight.set(0);
        keyboardProgress.set(0);
        finishKeyboard();
      });
    });
    return () => subscription.remove();
  }, [keyboardDismissed, keyboardHeight, keyboardProgress, finishKeyboard]);
  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        if (event.duration <= 0) return;
        const obstruction = keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset);
        const target = Math.max(0, event.height - keyboardOffset);
        // Moving focus to keep the keyboard up across a send reports a keyboard change that keeps its
        // height. Nothing lifts the list then, so a running push carries on instead of waiting it out.
        if (Math.abs(target - obstruction) < 1) return;
        keyboardMoving.set(true);
        // The scroll view skips a keyboard change that starts while it is frozen. The list then rides
        // the keyboard from here: to the end while it follows, or by the keyboard's change otherwise.
        if (liftFrozen.get()) {
          // The send's hold ends here, so the scroll view takes the keyboard's new room back as soon
          // as the keyboard rests, before the list settles at the end.
          sendHold.set(false);
          keyboardRide.set(true);
          rideFrom.set({ offset: scrollOffset.get(), obstruction, target });
          scheduleOnRN(diag, "chat.kbRide", {
            offset: Math.round(scrollOffset.get()),
            from: Math.round(obstruction),
            to: Math.round(target),
            following: following.get(),
          });
        }
        if (!moving.get()) return;
        cancelAnimation(position);
        moving.set(false);
        heldByKeyboard.set(activeRequest.get() ?? { owner: "resize", push: pushing.get() });
        activeRequest.set(null);
      },
      onMove: (event) => {
        "worklet";
        if (!keyboardRide.get() || dragging.get() || interrupted.get() || momentum.get()) return;
        const obstruction = Math.max(0, event.height - keyboardOffset);
        const end = Math.max(0, content.get() - viewport.get() + composerHeight.get() + obstruction);
        const y = keyboardRideOffset(rideFrom.get(), obstruction, end, following.get());
        if (y !== null) scrollTo(scrollViewRef, 0, y, false);
      },
      onEnd: finishKeyboard,
    },
    [
      keyboardMoving,
      interrupted,
      momentum,
      finishKeyboard,
      heldByKeyboard,
      activeRequest,
      moving,
      position,
      liftFrozen,
      sendHold,
      keyboardRide,
      rideFrom,
      scrollOffset,
      keyboardDismissed,
      keyboardHeight,
      keyboardOffset,
      dragging,
      content,
      viewport,
      composerHeight,
      following,
      scrollViewRef,
    ],
  );
  // A reply that takes the thinking row's place grows the list by the difference on the push curve,
  // the one the send moved on, rather than the quicker curve that keeps up with streaming words.
  const replyUnfolds = useCallback(() => {
    sendUntil.current = Math.max(sendUntil.current, Date.now() + REPLY_UNFOLD_MS);
  }, []);
  const guardReading = useCallback((ids: readonly string[], lead: string | null = null) => {
    readGuard.current = ids;
    readLead.current = lead;
  }, []);
  const rowTop = useCallback(
    (key: string) => {
      const list = listRef.current;
      const state = list?.getState();
      const at = state?.indexByKey(key);
      if (!list || !state || at === undefined) return Number.NaN;
      const anchor = list.anchorVisibleContent({ key, hold: false });
      return anchor ? state.scroll - anchor.offset : state.positionAtIndex(at) + header;
    },
    [header],
  );
  const readingFirsts = useCallback(
    (ids: readonly string[]) => {
      const state = listRef.current?.getState();
      const from = readingCandidates(ids, guardReleased.current);
      if (!state || !from.length) return null;
      return { firsts: from.map(rowTop), scroll: state.scroll };
    },
    [rowTop],
  );
  const leadTop = useCallback(() => (readLead.current ? rowTop(readLead.current) : Number.NaN), [rowTop]);
  const arrivalRoom = useCallback(() => {
    const m = measurements.current;
    return m.viewport - m.composer - keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset);
  }, [keyboardDismissed, keyboardHeight, keyboardOffset]);
  const readingStop = useCallback(
    (end: number, ids: readonly string[] = readGuard.current, allowance = 0) => {
      const read = readingFirsts(ids);
      const stop = read ? arrivalStop(end, read.firsts, header, CHAT_FOCUS_GAP, read.scroll, allowance) : null;
      if (!read || stop === null) return stop;
      return stopWithLead(stop, leadTop(), header, CHAT_FOCUS_GAP, read.scroll, arrivalRoom());
    },
    [header, readingFirsts, leadTop, arrivalRoom],
  );
  const readingOverflow = useCallback(
    (end: number, ids: readonly string[]) => {
      const read = readingFirsts(ids);
      const over = read ? arrivalOverflow(end, read.firsts, header, CHAT_FOCUS_GAP, read.scroll) : null;
      return over && Number.isFinite(over.overflow) ? Math.round(over.overflow) : null;
    },
    [header, readingFirsts],
  );
  const batchEnd = useCallback(
    (first: number, sizes: readonly (number | undefined)[], measured: boolean, room: number) =>
      measured && sizes.length >= 3
        ? first + sizes.reduce<number>((sum, size) => sum + (size ?? 0), 0) - room
        : endOffset(),
    [endOffset],
  );
  // Stopped at the first line, the list stays there while the rest arrives, also after a send.
  const stopReading = useCallback(
    (offset: number) => {
      growth.current = false;
      sendPinned.current = false;
      // A stopped list can hide the last row even inside the normal show threshold.
      setStopped(true);
      // A send still counted as landing would pass for the end while the last row shows.
      setSendLanding(false);
      setUserScrolled(true);
      setPinnedToLatest(false);
      setFollowing(false);
      heldStop.current = offset;
      moveTo({ owner: "anchor", push: true, offset });
    },
    [setStopped, moveTo, setFollowing],
  );
  // The one more look of a held arrival, asked for when the rows or the layout change. A drag, a
  // send or the latest button since has moved the queue's generation on, and the arrival is dropped.
  const retryArrival = useCallback(() => {
    if (!arrivalRetry.waiting()) return false;
    const pass = arrivalRetry.take(
      roomSerial.current,
      queue.generation(),
      shown.current && !pending.current && followLatest.current,
    );
    if (!pass) return false;
    diag("chat.arrival", { mode: "retry" });
    pass.again();
    return true;
  }, [arrivalRetry, queue]);
  const recheckArrival = useCallback(() => {
    const recheck = arrivalRecheck.current;
    if (recheck === null) return false;
    const list = listRef.current;
    const state = list?.getState();
    const index = state?.indexByKey(recheck.first);
    const sameTail = Boolean(state && state.indexByKey(recheck.last) === state.data.length - 1);
    const sizes =
      state && sameTail && index !== undefined
        ? state.data.slice(index).map((_row, offset): number | undefined => state.sizeAtIndex(index + offset))
        : null;
    const step = arrivalRecheckStep(recheck, queue.generation(), followLatest.current, sameTail, sizes);
    if (step === "wait") return true;
    if (!list || !state || index === undefined || sizes === null || step === "drop") {
      arrivalRecheck.current = null;
      return false;
    }
    if (interrupted.get()) return true;
    const anchor = list.anchorVisibleContent({ key: recheck.first, hold: false });
    const first = anchor ? state.scroll - anchor.offset : state.positionAtIndex(index) + header;
    if (!Number.isFinite(first)) return true;
    arrivalRecheck.current = null;
    const end = batchEnd(first, sizes, true, arrivalRoom());
    const overflow = readingOverflow(end, step.readFrom);
    if (readingStop(end, step.readFrom, arrivalAllowance(arrivalRoom())) !== null) {
      diag("chat.arrival", { mode: "recheck-stop", end: Math.round(end), overflow });
      return true;
    }
    diag("chat.arrival", { mode: "recheck", end: Math.round(end), overflow });
    // The provisional stop can still be in the motion queue. Replace it before asking to follow.
    invalidate();
    growth.current = true;
    setStopped(false);
    setFollowing(true);
    moveTo({ owner: "arrival", push: true });
    return true;
  }, [
    arrivalRoom,
    batchEnd,
    header,
    interrupted,
    invalidate,
    moveTo,
    queue,
    readingStop,
    readingOverflow,
    setFollowing,
    setStopped,
  ]);
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const previous = measurements.current.content;
      measurements.current.content = height;
      content.set(height);
      // A drag that ended near the end made the list follow again: the stop is over.
      if (stoppedAtFirst.current && followLatest.current) setStopped(false);
      if (!shown.current || pending.current || arrivalFrame.current !== null) return;
      // Until a held arrival has had its look, the list stays where it is.
      if (retryArrival()) return;
      // Rows that had no size when the list stopped for them are read when they are measured, not
      // on the first change of the content, which can be the composer or a row far above. When they
      // fit after all and the person hasn't moved the list, it goes on to the end.
      if (recheckArrival()) return;
      // Held at a first line, the list keeps that line under the header as its rows take their size,
      // until the person moves it.
      const held = heldStop.current;
      if (held !== null && stopHolds(stoppedAtFirst.current, followLatest.current)) {
        const free = !interrupted.get() && !dragging.get() && !momentum.get();
        const read = free ? readingFirsts(readGuard.current) : null;
        const again = read
          ? heldStopAgain(held, [...read.firsts, leadTop()], header, CHAT_FOCUS_GAP, endOffset())
          : null;
        if (again !== null) {
          diag("chat.arrival", { mode: "stop-again", from: Math.round(held), target: Math.round(again) });
          stopReading(again);
          return;
        }
      }
      // While a stop is on its way, the rows the run leaves on its way out stay below the end.
      if (stopHold.current && height > previous) return;
      if (engineEnd.current && (!(growth.current || sendPinned.current) || height <= previous)) {
        moveTo({ owner: "growth", push: false });
        return;
      }
      if (!followLatest.current || !(growth.current || sendPinned.current) || height <= previous) return;
      // A reply that grows past the room stops with its first line under the header.
      // A stop that leaves nothing below is no stop: the list follows on and the button stays away.
      const stop = readingStop(endOffset());
      if (stop !== null && stopHidesEnd(stop, endOffset())) {
        diag("chat.arrival", { mode: "grow-stop", target: Math.round(stop), end: Math.round(endOffset()) });
        stopReading(stop);
        return;
      }
      moveTo({ owner: "growth", push: Date.now() < sendUntil.current });
    },
    [
      content,
      moveTo,
      endOffset,
      readingStop,
      readingFirsts,
      stopReading,
      setStopped,
      recheckArrival,
      retryArrival,
      interrupted,
      dragging,
      momentum,
      header,
      leadTop,
    ],
  );
  const stopRelease = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdForStop = useCallback(
    (on: boolean) => {
      if (stopHold.current === on) return;
      if (stopRelease.current !== null) clearTimeout(stopRelease.current);
      stopRelease.current = null;
      const release = () => {
        stopRelease.current = null;
        stopHold.current = false;
        if (shown.current && !pending.current && followLatest.current) moveTo({ owner: "growth", push: false });
      };
      if (on) {
        stopHold.current = true;
        // A stop the server never confirms would hold growth for good.
        stopRelease.current = setTimeout(release, STOP_HOLD_MAX_MS);
        return;
      }
      stopRelease.current = setTimeout(release, CHAT_MOTION.replyAppear + COMPOSER_SETTLE_MS);
    },
    [moveTo],
  );
  useEffect(
    () => () => {
      if (stopRelease.current !== null) clearTimeout(stopRelease.current);
    },
    [],
  );
  const composerSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  // A growth the composer told before its layout: the room under the list heads for its height already,
  // so the layouts on the way there move nothing more.
  const composerGrowth = useRef<number | null>(null);
  const growthCheck = useRef<ReturnType<typeof setTimeout> | null>(null);
  const growComposer = useCallback(
    (by: number, duration: number) => {
      const from = composerGrowth.current ?? measurements.current.composer;
      if (by <= 0 || from <= 0 || !shown.current || reducedMotion) return;
      const target = from + by;
      composerGrowth.current = target;
      // A told growth that never lays out gives its room back.
      if (growthCheck.current !== null) clearTimeout(growthCheck.current);
      growthCheck.current = setTimeout(() => {
        growthCheck.current = null;
        if (composerGrowth.current !== target) return;
        composerGrowth.current = null;
        const rest = measurements.current.composer;
        if (Math.abs(rest - target) <= 0.5) return;
        scheduleOnUI(() => {
          "worklet";
          insetHeight.set(withChatSpring(rest, CHAT_SPRING.follow, reducedMotion));
        });
      }, duration + COMPOSER_SETTLE_MS);
      scheduleOnUI(() => {
        "worklet";
        insetPushing.set(false);
        insetMoving.set(true);
        insetHeight.set(
          withTiming(target, { duration, easing: COMPOSER_GROW_EASING }, (finished) => {
            if (finished) insetMoving.set(false);
          }),
        );
      });
    },
    [insetHeight, insetMoving, insetPushing, reducedMotion],
  );
  useEffect(
    () => () => {
      if (growthCheck.current !== null) clearTimeout(growthCheck.current);
      if (composerSettle.current !== null) clearTimeout(composerSettle.current);
    },
    [],
  );
  const onComposerLayout = useCallback(
    (event: Pick<LayoutChangeEvent, "nativeEvent">) => {
      const height = event.nativeEvent.layout.height + 20;
      const previous = measurements.current.composer;
      measurements.current.composer = height;
      composerHeight.set(height);
      if (composerEmpty.current) emptyComposer.current = height;
      if (sendComposer.current > 0 && height <= sendComposer.current + 0.5) sendComposer.current = 0;
      if (previous === height) return;
      const animates = previous > 0 && shown.current && !reducedMotion;
      const step = animates && Math.abs(height - previous) > COMPOSER_STEP;
      const told = composerGrowth.current;
      // On its way to a told height, the room under the list is already moving there.
      const riding = told !== null && animates && height > previous && height <= told + 0.5;
      if (told !== null && (!riding || Math.abs(height - told) <= 0.5)) composerGrowth.current = null;
      if (!riding)
        scheduleOnUI(() => {
          "worklet";
          if (!animates) {
            cancelAnimation(insetHeight);
            insetMoving.set(false);
            insetPushing.set(false);
            insetHeight.set(height);
            return;
          }
          // The composer's own resize reaches here as a layout every few frames, a few points at a time.
          // Those small steps glide on the short curve, so the list's end moves with the composer's
          // edge instead of in steps. A running push keeps its curve and only takes the new target.
          const spring = step || insetPushing.get() ? CHAT_SPRING.push : CHAT_SPRING.follow;
          insetPushing.set(spring === CHAT_SPRING.push);
          insetMoving.set(true);
          insetHeight.set(
            withChatSpring(height, spring, reducedMotion, (finished) => {
              if (!finished) return;
              insetMoving.set(false);
              insetPushing.set(false);
            }),
          );
        });
      if (previous === 0) return;
      // While the latest button would read a composer still growing or shrinking, it waits.
      composerResizing.set(true);
      if (composerSettle.current !== null) clearTimeout(composerSettle.current);
      composerSettle.current = setTimeout(() => {
        composerSettle.current = null;
        // A composer that stopped short of a told height gives the rest of the room back.
        if (composerGrowth.current !== null) {
          composerGrowth.current = null;
          const rest = measurements.current.composer;
          scheduleOnUI(() => {
            "worklet";
            insetHeight.set(withChatSpring(rest, CHAT_SPRING.follow, reducedMotion));
          });
        }
        composerResizing.set(false);
        catchUpToEnd("composer");
      }, COMPOSER_SETTLE_MS);
      // With the scroll view's correction frozen, a running push, or a list resting after a send, takes
      // the new height into its own curve: one move, not a jump and a push.
      if (shown.current && followLatest.current && !pending.current && (moving.get() || liftFrozen.get()))
        moveTo({ owner: "resize", push: step });
    },
    [
      composerHeight,
      insetHeight,
      insetMoving,
      insetPushing,
      composerResizing,
      reducedMotion,
      moving,
      liftFrozen,
      moveTo,
      catchUpToEnd,
    ],
  );
  useLayoutEffect(() => {
    if (!pending.current || !lastUserId || lastUserId === pending.current.baseline) return;
    pending.current = null;
    growth.current = true;
    sendUntil.current = Date.now() + SEND_GROWTH_MS;
    setSendSettling(false);
    reveal();
    landedSend.current = landingSend.current;
    // The sent message lands first. The thinking row waits until that push is nearly done, then joins
    // with a second push on the same curve, so the two never squeeze past the composer together.
    if (thinkingJoin.current !== null) clearTimeout(thinkingJoin.current);
    thinkingJoin.current = setTimeout(() => {
      thinkingJoin.current = null;
      releaseThinking();
    }, THINKING_JOIN_MS);
    if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
    arrivalFrame.current = null;
    if (followLatest.current) moveTo({ owner: "send", push: true });
    else {
      releaseThinking();
      setSendLanding(false);
    }
  }, [lastUserId, moveTo, reveal, releaseThinking]);
  useEffect(
    () => () => {
      if (thinkingJoin.current !== null) clearTimeout(thinkingJoin.current);
    },
    [],
  );

  useAnimatedReaction(
    () =>
      revealed.get() &&
      chatContentIsVisible(
        content.get(),
        viewport.get(),
        scrollOffset.get(),
        composerHeight.get() + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
      ),
    (visible, previous) => {
      if (visible === previous) return;
      scheduleOnRN(updateAtLatest, visible);
      scheduleOnRN(diag, "chat.atLatest", {
        visible,
        offset: Math.round(scrollOffset.get()),
        content: Math.round(content.get()),
      });
    },
  );
  useAnimatedReaction(
    () =>
      // While the keyboard or the composer moves, the offset and the room under the end change on
      // different frames; the end is read again once they rest.
      keyboardMoving.get() || composerResizing.get() || insetMoving.get()
        ? null
        : revealed.get()
          ? // A list held at a first line is at the end only once nothing is left below it.
            endNotice(
              endDistance(
                content.get(),
                viewport.get(),
                scrollOffset.get(),
                Math.max(
                  0,
                  insetHeight.get() +
                    keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
                ),
              ),
              END_SLACK,
              stopHolds(batchOverflow.get(), following.get()),
            )
          : "away",
    (atEnd, previous) => {
      if (atEnd !== null && atEnd !== previous) scheduleOnRN(updateAtScrollEnd, atEnd);
    },
  );
  // The latest button shows once the end is well out of reach and hides only when it is close again.
  // While the list follows the end, a reply that grows faster than the follow, or a glide down to a
  // send, is still on its way there: the button stays away instead of blinking. While the keyboard
  // lifts the list, or the composer changes height, the button keeps its state and reads the distance
  // once they rest.
  useAnimatedReaction(
    () =>
      keyboardMoving.get() || composerResizing.get() || insetMoving.get()
        ? null
        : revealed.get() && !moving.get() && !(following.get() && !dragging.get() && !batchOverflow.get())
          ? content.get() -
            scrollOffset.get() -
            viewport.get() +
            Math.max(
              0,
              insetHeight.get() + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
            )
          : 0,
    (distance) => {
      if (distance === null) return;
      const stopped = stopHolds(batchOverflow.get(), following.get());
      const far = latestButtonVisible(
        distance,
        farFromLatestNow.get(),
        LATEST_SHOW_DISTANCE,
        LATEST_HIDE_DISTANCE,
        stopped,
      );
      if (far === farFromLatestNow.get()) return;
      farFromLatestNow.set(far);
      scheduleOnRN(setFarFromLatest, far);
      scheduleOnRN(diag, "chat.latestButton", {
        shown: far,
        distance: Math.round(distance),
        batch: stopped,
      });
    },
  );
  useAnimatedReaction(
    () => scrollOffset.get(),
    (y) => {
      if (!revealed.get() || scrolledUp.get()) return;
      lowestOffset.set(Math.max(lowestOffset.get(), y));
      if (y >= lowestOffset.get() - 24) return;
      scrolledUp.set(true);
      scheduleOnRN(setUserScrolled, true);
    },
  );
  // Diagnostics: one-frame offset jumps of 20pt or more that no finger made, with the sizes that
  // moved, whether one of our springs or the keyboard was running, and the frames just before.
  const jumpTrail = useSharedValue<{ ms: number; y: number; c: number; i: number; k: number }[]>([]);
  useAnimatedReaction(
    () => ({ y: scrollOffset.get(), c: content.get(), k: keyboardHeight.get(), i: insetHeight.get() }),
    (now, before) => {
      const trail = jumpTrail.get();
      jumpTrail.set([
        ...trail.slice(-(JUMP_TRAIL - 1)),
        { ms: Date.now(), y: Math.round(now.y), c: Math.round(now.c), i: Math.round(now.i), k: Math.round(now.k) },
      ]);
      if (!before || !revealed.get() || dragging.get()) return;
      if (Math.abs(now.y - before.y) < JUMP_REPORT) return;
      // A long glide of ours moves this far by itself; it counts only when a size changed with it.
      if (moving.get() && now.c === before.c && now.i === before.i) return;
      // A fling moves this far by itself too, unless a size changed with it.
      if (momentum.get() && now.c === before.c && now.i === before.i) return;
      const at = Date.now();
      scheduleOnRN(diag, "chat.offsetJump", {
        trail: trail.map((frame) => ({ ...frame, ms: frame.ms - at })),
        momentum: momentum.get(),
        following: following.get(),
        from: Math.round(before.y),
        to: Math.round(now.y),
        content: Math.round(now.c),
        contentBefore: Math.round(before.c),
        inset: Math.round(now.i),
        insetBefore: Math.round(before.i),
        kbHeight: Math.round(now.k),
        viewport: Math.round(viewport.get()),
        moving: moving.get(),
        pushing: pushing.get(),
        keyboardMoving: keyboardMoving.get(),
        owner: activeRequest.get()?.owner ?? null,
        insetMoving: insetMoving.get(),
        liftFrozen: liftFrozen.get(),
        composer: Math.round(composerHeight.get()),
      });
    },
  );
  const swapping = useSharedValue(false);
  const swapOpacity = useSharedValue(1);
  const swapShift = useSharedValue(0);
  const historyStyle = useAnimatedStyle(() => ({
    opacity: swapping.get()
      ? swapOpacity.get()
      : withTiming(revealed.get() ? 1 : 0, { duration: 150, reduceMotion: ReduceMotion.System }),
  }));
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swapFrame = useRef<number | null>(null);
  const swapPending = useRef(false);
  const swapIn = useCallback(
    (from: number) => {
      if (swapTimer.current !== null) clearTimeout(swapTimer.current);
      swapTimer.current = null;
      swapPending.current = false;
      if (!swapping.get()) return;
      swapShift.set(from);
      swapShift.set(withChatSpring(0, CHAT_SPRING.push));
      swapOpacity.set(
        withTiming(
          1,
          { duration: LATEST_SWAP_IN_MS, easing: CHAT_EASE_OUT, reduceMotion: ReduceMotion.System },
          (done) => {
            if (done) swapping.set(false);
          },
        ),
      );
    },
    [swapping, swapShift, swapOpacity],
  );
  useLayoutEffect(() => {
    swapOnTouch.current = () => {
      if (swapPending.current) swapIn(swapShift.get());
    };
  }, [swapIn, swapShift]);
  const leaveForLatest = useCallback(() => {
    const ticket = ++navigation.current;
    if (reducedMotion || !shown.current) return ticket;
    swapPending.current = true;
    swapping.set(true);
    const out = { duration: LATEST_SWAP_OUT_MS, easing: CHAT_EASE_IN_OUT, reduceMotion: ReduceMotion.System };
    swapOpacity.set(withTiming(0, out));
    swapShift.set(withTiming(-LATEST_SWAP_SHIFT, out));
    if (swapTimer.current !== null) clearTimeout(swapTimer.current);
    swapTimer.current = setTimeout(() => swapIn(swapShift.get()), LATEST_SWAP_GIVE_UP_MS);
    return ticket;
  }, [reducedMotion, swapping, swapOpacity, swapShift, swapIn]);
  // The latest rows come in once the new list sits at its end, never on a frame of the old one.
  useLayoutEffect(() => {
    if (!latestGeneration || !swapPending.current) return;
    const started = Date.now();
    let frames = 0;
    if (swapFrame.current !== null) cancelAnimationFrame(swapFrame.current);
    swapFrame.current = requestAnimationFrame(function land() {
      swapFrame.current = null;
      const state = listRef.current?.getState();
      const placed = state !== undefined && state.data.length > 0 && state.distanceFromEnd <= LANDED_DISTANCE;
      frames = placed ? frames + 1 : 0;
      if (frames >= 2 || Date.now() - started >= LANDING_FALLBACK_MS) swapIn(LATEST_SWAP_SHIFT);
      else swapFrame.current = requestAnimationFrame(land);
    });
  }, [latestGeneration, swapIn]);
  const stayForLatest = useCallback(
    (ticket: number) => {
      if (ticket === navigation.current && swapPending.current) swapIn(swapShift.get());
    },
    [swapIn, swapShift],
  );
  useEffect(
    () => () => {
      if (swapTimer.current !== null) clearTimeout(swapTimer.current);
      if (swapFrame.current !== null) cancelAnimationFrame(swapFrame.current);
    },
    [],
  );
  const sendHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const beginSend = useCallback(() => {
    invalidate();
    momentum.set(false);
    if (thinkingJoin.current !== null) clearTimeout(thinkingJoin.current);
    thinkingJoin.current = null;
    sendPinned.current = true;
    readGuard.current = [];
    arrivalRecheck.current = null;
    arrivalRetry.drop();
    setStopped(false);
    setOpeningFollow(false);
    setPinnedToLatest(false);
    // A send from screens up glides the whole way down on the push curve. The rows on the way are
    // drawn ahead for it, so the glide passes through the conversation instead of empty space.
    const distance = endOffset() - scrollOffset.get();
    setGlideReach(distance > measurements.current.viewport ? Math.ceil(distance) : 0);
    diag("chat.send", {
      distance: Math.round(distance),
      glide: distance > measurements.current.viewport,
      keyboard: Math.round(keyboardHeight.get()),
      composer: Math.round(measurements.current.composer),
      emptyComposer: Math.round(emptyComposer.current),
    });
    setFollowing(true);
    interrupted.set(false);
    sendComposer.current = emptyComposer.current;
    pending.current = { baseline: current.current.lastUserId };
    setThinkingHeld(true);
    setSendSettling(true);
    landingSend.current += 1;
    setSendLanding(true);
    sendHold.set(true);
    if (sendHoldTimer.current !== null) clearTimeout(sendHoldTimer.current);
    sendHoldTimer.current = setTimeout(() => {
      sendHoldTimer.current = null;
      sendHold.set(false);
      sendComposer.current = 0;
    }, SEND_LIFT_HOLD_MS);
  }, [
    invalidate,
    momentum,
    endOffset,
    interrupted,
    keyboardHeight,
    scrollOffset,
    setFollowing,
    sendHold,
    setStopped,
    arrivalRetry,
  ]);
  useEffect(
    () => () => {
      if (sendHoldTimer.current !== null) clearTimeout(sendHoldTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!glideReach) return;
    const timer = setTimeout(() => setGlideReach(0), SEND_SETTLE_FALLBACK_MS);
    return () => clearTimeout(timer);
  }, [glideReach]);
  const cancelSend = useCallback(() => {
    if (sendHoldTimer.current !== null) clearTimeout(sendHoldTimer.current);
    sendHoldTimer.current = null;
    sendHold.set(false);
    sendComposer.current = 0;
    sendPinned.current = false;
    pending.current = null;
    growth.current = false;
    setSendSettling(false);
    setSendLanding(false);
    if (thinkingJoin.current !== null) clearTimeout(thinkingJoin.current);
    thinkingJoin.current = null;
    releaseThinking();
  }, [releaseThinking, sendHold]);
  const leaveLatest = useCallback(() => {
    setUserScrolled(true);
    setPinnedToLatest(false);
    setFollowing(false);
  }, [setFollowing]);
  const followFrom = useCallback(
    (scrollY: number) => {
      const m = measurements.current;
      const near = chatContentIsVisible(
        m.content,
        m.viewport,
        scrollY,
        m.composer + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
        END_SLACK,
      );
      // A touch that didn't move the list up keeps it following, even when a streaming reply grew
      // past the end while the finger was down.
      const from = dragFrom.current;
      const follow = near || (from?.following === true && scrollY >= from.offset - END_SLACK);
      if (!follow) sendPinned.current = false;
      growth.current = follow;
      setFollowing(follow);
    },
    [keyboardHeight, keyboardOffset, keyboardDismissed, setFollowing],
  );

  const onScrollBeginDrag = useCallback(() => {
    clearChartTooltips();
    resumeAfterTap.current = false;
    heldStop.current = null;
    dragFrom.current = { offset: scrollOffset.get(), following: followLatest.current };
    diag("chat.drag", {
      offset: Math.round(scrollOffset.get()),
      following: followLatest.current,
      moving: moving.get(),
    });
    interrupt();
    momentum.set(false);
    dragging.set(true);
    setOpeningFollow(false);
    leaveLatest();
    reveal();
    cancelSend();
  }, [interrupt, leaveLatest, reveal, cancelSend, dragging, momentum, moving, scrollOffset]);
  const openAt = useCallback(
    async (rowId: string, unread = false, place?: number, startedThere = false): Promise<boolean> => {
      // A finger that rests on the list doesn't keep the row from its place. Only a drag does.
      if (dragging.get() || momentum.get()) return false;
      interrupt();
      setOpeningFollow(false);
      setPinnedToLatest(false);
      dragFrom.current = null;
      sendPinned.current = false;
      arrivalRetry.drop();
      setStopped(false);
      if (unread) setFollowing(false);
      else leaveLatest();
      const epoch = queue.generation();
      placing.current = epoch;
      let viewOffset = place ?? header + CHAT_FOCUS_GAP;
      let shown: number | null = null;
      // A list that started at the row has placed it already. Its place is read once and the row is
      // moved only when a remembered place differs.
      let byList = false;
      let listMiss: string | null = startedThere ? null : "notStarted";
      if (startedThere) {
        const list = listRef.current;
        const state = list?.getState();
        const at = state?.indexByKey(rowId);
        if (!list || !state || at === undefined) listMiss = "noRow";
        else if (state.sizeAtIndex(at) === undefined) listMiss = "unmeasured";
        else {
          const anchor = list.anchorVisibleContent({ key: rowId, hold: false });
          const seen = anchor ? -anchor.offset : state.positionAtIndex(at) + header - state.scroll;
          if (seen >= 0 && seen < state.scrollLength) {
            if (place === undefined || Math.abs(seen - place) <= FOCUS_PLACE_TOLERANCE) {
              shown = seen;
              byList = true;
            } else {
              listMiss = "placeOff";
              viewOffset += place - seen;
            }
          } else listMiss = `offscreen:${Math.round(seen)}`;
        }
      }
      try {
        for (let attempt = 0; !byList && attempt < FOCUS_PLACE_ATTEMPTS; attempt += 1) {
          const list = listRef.current;
          if (!list || queue.generation() !== epoch) break;
          const index = list.getState().indexByKey(rowId);
          if (index === undefined) {
            await afterLayout();
            continue;
          }
          await list.scrollToIndex({ index, viewOffset, viewPosition: 0, animated: false });
          await afterLayout();
          if (queue.generation() !== epoch || listRef.current !== list) break;
          const state = list.getState();
          const resolved = state.indexByKey(rowId);
          if (resolved === undefined) continue;
          // Steer by where the row is laid out once measured, not by an estimate or a moving view.
          const anchor = list.anchorVisibleContent({ key: rowId, hold: false });
          const next = anchor ? -anchor.offset : state.positionAtIndex(resolved) + header - state.scroll;
          const measured = state.sizeAtIndex(resolved) !== undefined;
          if (place !== undefined) {
            // A remembered place is measured from the viewport top, which the list's index offset
            // doesn't match exactly, so steer by what actually landed.
            if (Math.abs(next - place) <= FOCUS_PLACE_TOLERANCE) break;
            viewOffset += place - next;
            continue;
          }
          if (measured && shown !== null && Math.abs(next - shown) <= FOCUS_PLACE_TOLERANCE) break;
          shown = measured ? next : null;
        }
        const list = listRef.current;
        const state = list?.getState();
        const end = endOffset();
        const landing = state ? openLanding(state.scroll, end, unread, END_SLACK, bareEnd()) : null;
        if (list && state && landing !== null && queue.generation() === epoch) {
          diag("chat.openLanding", {
            unread,
            scroll: Math.round(state.scroll),
            end: Math.round(end),
            moved: Math.round(landing - state.scroll),
          });
          await list.scrollToOffset({ offset: landing, animated: false });
          await afterLayout();
        }
      } catch {}
      if (placing.current === epoch) placing.current = null;
      if (queue.generation() !== epoch) return false;
      diag("chat.openAt", {
        row: rowId.slice(0, 8),
        unread,
        place: place === undefined ? null : Math.round(place),
        landed: shown === null ? null : Math.round(shown),
        byList,
        listMiss,
        toEnd: Math.round(endOffset() - (listRef.current?.getState().scroll ?? 0)),
      });
      reveal();
      // A finger that is still down keeps the list held until it lifts.
      if (listReleases(touching.current, false)) resumeTouch();
      const state = unread ? listRef.current?.getState() : undefined;
      if (state) {
        followFrom(state.scroll);
      }
      return true;
    },
    [
      dragging,
      momentum,
      queue,
      interrupt,
      resumeTouch,
      leaveLatest,
      header,
      reveal,
      followFrom,
      setFollowing,
      endOffset,
      bareEnd,
      setStopped,
      arrivalRetry,
    ],
  );
  const returnToLatest = useCallback(
    (ticket: number, pin = false) => {
      if (ticket !== navigation.current) return;
      invalidate();
      interrupted.set(false);
      growth.current = pin;
      guardReleased.current = readGuard.current;
      arrivalRetry.drop();
      setStopped(false);
      diag("chat.returnToLatest", { pin });
      setFollowing(true);
      setPinnedToLatest(pin);
      setLatestGeneration((generation) => generation + 1);
    },
    [invalidate, interrupted, setFollowing, setStopped, arrivalRetry],
  );
  const onScrollEndDrag = useCallback(
    (event: { nativeEvent: Pick<NativeScrollEvent, "contentOffset"> }) => {
      resumeTouch();
      momentum.set(false);
      dragging.set(false);
      followFrom(event.nativeEvent.contentOffset.y);
    },
    [resumeTouch, followFrom, dragging, momentum],
  );
  const beginMomentum = useCallback(() => {
    invalidate();
    momentum.set(true);
    keyboardRide.set(false);
    cancelAnimation(position);
    moving.set(false);
  }, [invalidate, keyboardRide, momentum, moving, position]);
  const endMomentum = useCallback(() => momentum.set(false), [momentum]);
  const resetRoom = useCallback(() => {
    interrupt();
    cancelSend();
    dragging.set(false);
    momentum.set(false);
    sendPinned.current = false;
    readGuard.current = [];
    guardReleased.current = [];
    arrivalRecheck.current = null;
    roomSerial.current += 1;
    arrivalRetry.drop();
    setStopped(false);
    resumeAfterTap.current = false;
    dragFrom.current = null;
    resumeTouch();
  }, [interrupt, cancelSend, dragging, momentum, resumeTouch, setStopped, arrivalRetry]);
  const scrollToLatest = useCallback(() => {
    navigation.current += 1;
    invalidate();
    momentum.set(false);
    resumeTouch();
    growth.current = true;
    guardReleased.current = readGuard.current;
    arrivalRetry.drop();
    setStopped(false);
    setFollowing(true);
    moveTo({ owner: "latest", push: true });
  }, [invalidate, momentum, moveTo, resumeTouch, setFollowing, setStopped, arrivalRetry]);
  const pinToLatest = useCallback(() => {
    setPinnedToLatest(false);
    scrollToLatest();
  }, [scrollToLatest]);
  // readFromIds are where reading may start, in order: the row with the New line when it is in the
  // batch, then the first bubble of replies that keep coming one after another. When the rows from
  // there are taller than the room, that row reaches the top and the list stops. Without one the
  // list follows the end. Replies caught up on return go to the end from wherever the list was left:
  // which of them were read elsewhere can't be told, so none is a place to stop. `awayFrom` is when
  // the app went away; a list touched since, or still moving under the finger, is left alone.
  const followArrival = useCallback(
    (firstNewId: string, readFromIds: readonly string[], awayFrom: number | null = null) => {
      if (arrivalFrame.current !== null) return;
      const catchUp =
        awayFrom !== null && touchedAt.current < awayFrom && !touching.current && !dragging.get() && !momentum.get();
      if (catchUp) {
        resumeTouch();
        arrivalRetry.drop();
        setStopped(false);
        setFollowing(true);
      }
      const epoch = queue.generation();
      // An arrival still held for its one more look is taken over by this one. The list followed
      // the end when it came and hasn't been moved since, and one pass places the list for both.
      const held = arrivalRetry.take(roomSerial.current, epoch, followLatest.current);
      const following = catchUp || held !== null || atLatestNow.current || growth.current || sendPinned.current;
      if (!shown.current || pending.current || !followLatest.current || !following) return;
      const pass: HeldArrival = {
        room: roomSerial.current,
        first: firstNewId,
        readFrom: catchUp ? [] : held ? arrivalCandidates(held.readFrom, readFromIds) : readFromIds,
        epoch,
        frames: 0,
        retried: false,
        again: () => {
          arrivalFrame.current = requestAnimationFrame(place);
        },
      };
      function place() {
        arrivalFrame.current = null;
        const list = listRef.current;
        const state = list?.getState();
        if (!list || !state || pending.current || !followLatest.current || queue.generation() !== epoch) return;
        const index = state.indexByKey(firstNewId);
        if (index === undefined) {
          // The list doesn't have the row. After the frames run out the arrival is held, the list
          // stays where it is, and it looks once more when the rows or the layout change.
          const next = arrivalRetry.miss(pass);
          if (next === "wait") arrivalFrame.current = requestAnimationFrame(place);
          else diag("chat.arrival", { mode: next, frames: pass.frames });
          return;
        }
        const arrivedSizes = state.data
          .slice(index)
          .map((_row, offset): number | undefined => state.sizeAtIndex(index + offset));
        const measured = arrivedSizes.every((size) => size !== undefined);
        pass.frames += 1;
        if (pass.frames < 3 || (!measured && pass.frames < ARRIVAL_MEASURE_FRAMES)) {
          arrivalFrame.current = requestAnimationFrame(place);
          return;
        }
        const anchor = list.anchorVisibleContent({ key: firstNewId, hold: false });
        const first = anchor ? state.scroll - anchor.offset : state.positionAtIndex(index) + header;
        if (!Number.isFinite(first)) return;
        // Native content-size callbacks can trail measured rows by a frame. Compute
        // the batch height from those rows, not an earlier footer or estimated size.
        const room = arrivalRoom();
        const end = batchEnd(first, arrivedSizes, measured, room);
        // Reading starts at the first of the candidates whose first line is still in view. One that
        // has already gone past the header was read, or followed while it grew. Rows without a size
        // can't be trusted to fit, so the list stops at the candidate until they are measured.
        const hasCandidate = readingCandidates(pass.readFrom, guardReleased.current).length > 0;
        const allowance = measured ? arrivalAllowance(room) : 0;
        const target = readingStop(
          measured || !hasCandidate ? end : Number.POSITIVE_INFINITY,
          pass.readFrom,
          allowance,
        );
        diag("chat.arrival", {
          mode: target === null ? (hasCandidate ? "fit" : "end") : "stop",
          overflow: measured ? readingOverflow(end, pass.readFrom) : null,
          allowance,
          scroll: Math.round(state.scroll),
          target: target === null ? null : Math.round(target),
          end: Math.round(end),
          room: Math.round(room),
          measured,
          frames: pass.frames,
          retried: pass.retried,
        });
        // A second look that still has no sizes doesn't go to an end made of estimated heights.
        if (arrivalStays(pass, target, measured)) return;
        if (target === null) {
          growth.current = true;
          setStopped(false);
          if (stopHold.current) return;
          // A reply moves the list on the send's curve, whether it comes alone or in a batch.
          moveTo({ owner: "arrival", push: true });
          return;
        }
        stopReading(target);
        if (measured) return;
        const last = state.data.at(-1)?.id;
        if (typeof last !== "string") return;
        const recheck = { epoch, first: firstNewId, last, readFrom: pass.readFrom };
        arrivalRecheck.current = recheck;
        // A row can measure exactly as tall as its estimate, with no content-size event. Check
        // through the next few layouts, then rely on size events for any rows that measure later.
        if (arrivalRecheckFrame.current !== null) cancelAnimationFrame(arrivalRecheckFrame.current);
        let frames = 0;
        arrivalRecheckFrame.current = requestAnimationFrame(function look() {
          arrivalRecheckFrame.current = null;
          if (arrivalRecheck.current !== recheck) return;
          recheckArrival();
          if (arrivalRecheck.current === recheck && ++frames < ARRIVAL_MEASURE_FRAMES)
            arrivalRecheckFrame.current = requestAnimationFrame(look);
        });
      }
      arrivalFrame.current = requestAnimationFrame(place);
    },
    [
      queue,
      arrivalRetry,
      setStopped,
      setFollowing,
      momentum,
      dragging,
      resumeTouch,
      header,
      moveTo,
      arrivalRoom,
      batchEnd,
      readingStop,
      readingOverflow,
      stopReading,
      recheckArrival,
    ],
  );
  // For the chat.prepend diagnostic: what decides whether the list keeps its place when history
  // lands above the rows, read at that moment and again once the content has grown.
  const placeFlags = useRef({ openingFollow, pinnedToLatest, catchingUp });
  placeFlags.current = { openingFollow, pinnedToLatest, catchingUp };
  const placeDiag = useCallback(
    () => ({
      followsEnd: nativeEnd.current,
      touchActive: touching.current,
      ...placeFlags.current,
      following: followLatest.current,
      kbMoving: keyboardMoving.get(),
      dragging: dragging.get(),
      momentum: momentum.get(),
      moving: moving.get(),
      frozen: liftFrozen.get(),
      offset: Math.round(scrollOffset.get()),
      content: Math.round(measurements.current.content),
    }),
    [keyboardMoving, dragging, momentum, moving, liftFrozen, scrollOffset],
  );

  return useMemo(
    () => ({
      listRef,
      listPlaced,
      startsAtEnd: !holdOpening,
      atLatest,
      atBottom: atScrollEnd || (sendLanding && atLatest),
      farFromLatest,
      userScrolled,
      historyVisible,
      drawWide,

      sendSettling,
      thinkingHeld,
      replyUnfolds,
      glideReach,
      composerHeight,
      insetHeight,
      liftFrozen,
      composerStyle,
      keyboardHeight,
      keyboardProgress,
      // The list rises and falls with the keyboard wherever it stands, like iMessage: the line above
      // the composer stays above it. Near an edge it moves only as far as the content allows.
      keyboardLiftBehavior: "always" as const,
      followsEnd,
      libraryEnd,
      libraryFrame,
      scrollOffset,
      moving,
      following,
      momentum,
      dragging,
      atEnd,
      historyStyle,
      scrollViewRef,
      touchStart,
      getRevision,
      beginMomentum,
      endMomentum,
      resetRoom,
      touchEnd,
      touchCancel,
      onListReady,

      onViewportLayout,
      onContentSizeChange,
      onComposerLayout,
      growComposer,
      holdForStop,
      onScrollBeginDrag,
      onScrollEndDrag,
      beginSend,
      cancelSend,
      setComposerEmpty,
      scrollToLatest,
      pinToLatest,
      followArrival,
      retryArrival,
      guardReading,
      openAt,
      returnToLatest,
      leaveForLatest,
      stayForLatest,
      swapShift,
      latestGeneration,
      placeDiag,
    }),
    [
      listPlaced,
      holdOpening,
      atLatest,
      atScrollEnd,
      farFromLatest,
      sendLanding,
      userScrolled,
      historyVisible,
      drawWide,
      sendSettling,
      thinkingHeld,
      replyUnfolds,
      glideReach,
      composerHeight,
      insetHeight,
      liftFrozen,
      composerStyle,
      keyboardHeight,
      keyboardProgress,
      followsEnd,
      libraryEnd,
      libraryFrame,
      scrollOffset,
      moving,
      following,
      momentum,
      dragging,
      atEnd,
      historyStyle,
      scrollViewRef,
      touchStart,
      getRevision,
      beginMomentum,
      endMomentum,
      resetRoom,
      touchEnd,
      touchCancel,
      onListReady,

      onViewportLayout,
      onContentSizeChange,
      onComposerLayout,
      growComposer,
      holdForStop,
      onScrollBeginDrag,
      onScrollEndDrag,
      beginSend,
      cancelSend,
      setComposerEmpty,
      scrollToLatest,
      pinToLatest,
      followArrival,
      retryArrival,
      guardReading,
      openAt,
      returnToLatest,
      leaveForLatest,
      stayForLatest,
      swapShift,
      latestGeneration,
      placeDiag,
    ],
  );
}

export type ChatMotion = ReturnType<typeof useChatMotion>;
