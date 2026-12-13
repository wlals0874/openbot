import type { LegendListRef } from "@legendapp/list/react-native";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Keyboard, type LayoutChangeEvent, type NativeScrollEvent, type ScrollView } from "react-native";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import {
  cancelAnimation,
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
import { diag } from "@/shared/lib/diag-log";
import { useReducedMotion } from "@/shared/lib/motion";
import { isAndroid } from "@/shared/lib/platform";
import { arrivalDestination, latestButtonVisible } from "../model/chat-arrival-policy";
import { chatContentIsVisible } from "../model/chat-layout";
import {
  CHAT_EASE_IN_OUT,
  CHAT_EASE_OUT,
  CHAT_SPRING,
  LATEST_HIDE_DISTANCE,
  LATEST_SHOW_DISTANCE,
} from "../model/chat-motion-tokens";
import { withChatSpring } from "../model/chat-spring";

export const CHAT_ROW_GAP = 10;
const FOCUS_GAP = 12;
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
// One rule for "at the end", shared by the keyboard lift, follow, the end state and the latest
// button: a list resting a little above the end, or one a streaming reply has just outgrown, still
// counts.
const END_SLACK = 48;
const LANDING_FALLBACK_MS = 1000;
const SEND_SETTLE_FALLBACK_MS = 1000;
const ARRIVAL_MEASURE_FRAMES = 30;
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
// A window of older rows has no latest rows below it, so going to the latest swaps the whole list.
// The old rows slide up this far as they fade, and the latest rise from as far below on the push
// curve, so the swap reads as moving down the conversation instead of a cut.
const LATEST_SWAP_SHIFT = 40;
const LATEST_SWAP_OUT_MS = 150;
const LATEST_SWAP_IN_MS = 200;
// The old rows come back if the latest ones have not arrived by then.
const LATEST_SWAP_GIVE_UP_MS = 3000;

type ChatSpring = (typeof CHAT_SPRING)[keyof typeof CHAT_SPRING];

export function useChatMotion(
  header: number,
  keyboardOffset: number,
  ready: boolean,
  hasRows: boolean,
  lastUserId: string | null,
  requiredInputId: string | null = null,
  holdOpening = false,
  catchingUp = false,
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
  useEffect(() => {
    const subscription = Keyboard.addListener("keyboardDidHide", () => {
      keyboardDismissed.set(true);
      keyboardHeight.set(0);
      keyboardProgress.set(0);
    });
    return () => subscription.remove();
  }, [keyboardHeight, keyboardProgress, keyboardDismissed]);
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
  const farFromLatestNow = useSharedValue(false);
  const [farFromLatest, setFarFromLatest] = useState(false);
  const [sendLanding, setSendLanding] = useState(false);
  const landingSend = useRef(0);
  const landedSend = useRef(0);

  const atLatestNow = useRef(false);
  const [userScrolled, setUserScrolled] = useState(false);
  const [historyVisible, setHistoryVisible] = useState(false);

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
  const lastRequiredInputId = useRef(requiredInputId);
  const requiredInputFrame = useRef<number | null>(null);

  const arrivalFrame = useRef<number | null>(null);

  const measurements = useRef({ viewport: 0, content: 0, composer: 0 });
  const [placedWithRows, setPlacedWithRows] = useState<boolean | null>(null);
  const listPlaced = !hasRows || placedWithRows === true;
  const shown = useRef(false);
  const [openingFollow, setOpeningFollow] = useState(!holdOpening);
  const [pinnedToLatest, setPinnedToLatest] = useState(false);
  const heldOpening = useRef(holdOpening);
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

  const reachScrollEnd = useCallback(() => {
    batchOverflow.set(false);
    setAtScrollEnd(true);
    if (landedSend.current === landingSend.current) setSendLanding(false);
  }, [batchOverflow]);
  const updateAtScrollEnd = useCallback(
    (atEnd: boolean) => {
      if (reachEndFrame.current !== null) cancelAnimationFrame(reachEndFrame.current);
      reachEndFrame.current = null;
      if (atEnd) {
        // While rows are re-measured the content size can move a frame before the offset does,
        // which reads as the end for that one frame; only trust an arrival that holds.
        reachEndFrame.current = requestAnimationFrame(() => {
          reachEndFrame.current = null;
          reachScrollEnd();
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
    if (state && state.distanceFromEnd <= END_SLACK) reachScrollEnd();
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

  useLayoutEffect(() => {
    if (holdOpening) heldOpening.current = true;
    if (shown.current || !listPlaced || !ready || holdOpening) return;
    const held = heldOpening.current;
    heldOpening.current = false;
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
    const landed = () => {
      const state = listRef.current?.getState();
      return !state || state.distanceFromEnd <= LANDED_DISTANCE || Date.now() - started >= LANDING_FALLBACK_MS;
    };
    if (landed()) {
      reveal();
      return;
    }
    let frame = requestAnimationFrame(function land() {
      if (shown.current) return;
      if (landed()) reveal();
      else frame = requestAnimationFrame(land);
    });
    return () => cancelAnimationFrame(frame);
  }, [listPlaced, ready, holdOpening, hasRows, reveal]);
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
  useLayoutEffect(() => {
    if (requiredInputId !== lastRequiredInputId.current && requiredInputId && followLatest.current && shown.current) {
      if (requiredInputFrame.current !== null) cancelAnimationFrame(requiredInputFrame.current);
      requiredInputFrame.current = requestAnimationFrame(() => {
        requiredInputFrame.current = null;
        if (followLatest.current) void listRef.current?.scrollToEnd({ animated: !reducedMotion });
      });
    }
    lastRequiredInputId.current = requiredInputId;
  }, [requiredInputId, reducedMotion]);
  useEffect(
    () => () => {
      if (requiredInputFrame.current !== null) cancelAnimationFrame(requiredInputFrame.current);

      if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
    },
    [],
  );

  const onViewportLayout = useCallback(
    (event: Pick<LayoutChangeEvent, "nativeEvent">) => {
      measurements.current.viewport = event.nativeEvent.layout.height;
      viewport.set(event.nativeEvent.layout.height);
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
  const heldByKeyboard = useSharedValue(false);
  // While a push of ours runs, and for a moment after a send, the scroll view's own keyboard and
  // composer corrections are frozen: they start from where the list was a frame ago and pull it off
  // the push. A keyboard change in that time is followed here, frame by frame.
  const pushing = useSharedValue(false);
  const sendHold = useSharedValue(false);
  const keyboardRide = useSharedValue(false);
  const liftFrozen = useSharedValue(false);
  const rideFrom = useSharedValue({ offset: 0, obstruction: 0, target: 0 });
  useAnimatedReaction(
    () => (moving.get() && pushing.get()) || sendHold.get() || keyboardRide.get(),
    (frozen) => liftFrozen.set(frozen),
  );
  const growth = useRef(false);
  const sendUntil = useRef(0);
  const moveTo = useCallback(
    (target: number, spring: ChatSpring, send = false) => {
      scheduleOnUI(() => {
        "worklet";
        if (interrupted.get() || dragging.get()) {
          if (send) scheduleOnRN(releaseThinking);
          return;
        }
        if (keyboardMoving.get()) {
          heldByKeyboard.set(true);
          scheduleOnRN(diag, "chat.move.held", { target: Math.round(target), by: "keyboard" });
          if (send) scheduleOnRN(releaseThinking);
          return;
        }
        const continuing = moving.get();
        if (!continuing) position.set(scrollOffset.get());
        if (Math.abs(target - position.get()) < 0.5) {
          if (send) scheduleOnRN(releaseThinking);
          return;
        }
        // Streaming retargets of the follow spring are frequent; only new moves and pushes are logged.
        if (!continuing || spring === CHAT_SPRING.push)
          scheduleOnRN(diag, "chat.move", {
            from: Math.round(position.get()),
            target: Math.round(target),
            spring: spring === CHAT_SPRING.push ? "push" : "follow",
            continuing,
            send,
          });
        moving.set(true);
        pushing.set(spring === CHAT_SPRING.push);
        position.set(
          withChatSpring(target, spring, reducedMotion, (finished) => {
            if (!finished) return;
            if (!interrupted.get()) scrollTo(scrollViewRef, 0, target, false);
            moving.set(false);
          }),
        );
      });
    },
    [
      dragging,
      heldByKeyboard,
      interrupted,
      keyboardMoving,
      moving,
      position,
      pushing,
      reducedMotion,
      releaseThinking,
      scrollOffset,
      scrollViewRef,
    ],
  );
  useAnimatedReaction(
    () => (moving.get() && !interrupted.get() ? position.get() : null),
    (y) => {
      if (y !== null) scrollTo(scrollViewRef, 0, y, false);
    },
  );
  const interrupt = useCallback(() => {
    interrupted.set(true);
    listRef.current?.cancelScroll();
    cancelAnimation(position);
    moving.set(false);
    if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
    arrivalFrame.current = null;
  }, [interrupted, moving, position]);
  const resumeTouch = useCallback(() => interrupted.set(false), [interrupted]);
  const endOffset = useCallback(() => {
    const m = measurements.current;
    return Math.max(
      0,
      m.content -
        m.viewport +
        m.composer +
        keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
    );
  }, [keyboardDismissed, keyboardHeight, keyboardOffset]);
  const catchUpAfterKeyboard = useCallback(() => {
    if (shown.current && followLatest.current && !pending.current) moveTo(endOffset(), CHAT_SPRING.follow);
  }, [moveTo, endOffset]);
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
        }
        if (!moving.get()) return;
        cancelAnimation(position);
        moving.set(false);
        heldByKeyboard.set(true);
      },
      onMove: (event) => {
        "worklet";
        if (!keyboardRide.get() || dragging.get()) return;
        const obstruction = Math.max(0, event.height - keyboardOffset);
        const end = Math.max(0, content.get() - viewport.get() + composerHeight.get() + obstruction);
        const from = rideFrom.get();
        // Following, the list reaches the end on the keyboard's own curve, from where it was when the
        // keyboard started, rather than jumping to it on the first frame: a push the keyboard cut
        // short, such as a long message's, would otherwise cover hundreds of points in one frame.
        const share = Math.min(1, Math.max(0, (obstruction - from.obstruction) / (from.target - from.obstruction)));
        const y = following.get()
          ? from.offset + (end - from.offset) * share
          : Math.min(end, Math.max(0, from.offset + obstruction - from.obstruction));
        scrollTo(scrollViewRef, 0, y, false);
      },
      onEnd: () => {
        "worklet";
        const rode = keyboardRide.get();
        keyboardRide.set(false);
        if (!keyboardMoving.get()) return;
        keyboardMoving.set(false);
        if (!heldByKeyboard.get() && !rode) return;
        heldByKeyboard.set(false);
        scheduleOnRN(catchUpAfterKeyboard);
      },
    },
    [
      keyboardMoving,
      heldByKeyboard,
      moving,
      position,
      catchUpAfterKeyboard,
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
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const previous = measurements.current.content;
      measurements.current.content = height;
      content.set(height);
      if (
        !shown.current ||
        !followLatest.current ||
        !(growth.current || sendPinned.current) ||
        height <= previous ||
        pending.current ||
        arrivalFrame.current !== null
      )
        return;
      moveTo(endOffset(), Date.now() < sendUntil.current ? CHAT_SPRING.push : CHAT_SPRING.follow);
    },
    [content, endOffset, moveTo],
  );
  const composerSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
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
      if (previous === height) return;
      const animates = previous > 0 && shown.current && !reducedMotion;
      const step = animates && Math.abs(height - previous) > COMPOSER_STEP;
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
        composerResizing.set(false);
      }, COMPOSER_SETTLE_MS);
      // With the scroll view's correction frozen, a running push, or a list resting after a send, takes
      // the new height into its own curve: one move, not a jump and a push.
      if (shown.current && followLatest.current && !pending.current && (moving.get() || liftFrozen.get()))
        moveTo(endOffset(), CHAT_SPRING.push);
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
      endOffset,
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
    arrivalFrame.current = requestAnimationFrame(() => {
      arrivalFrame.current = null;
      if (followLatest.current) moveTo(endOffset(), CHAT_SPRING.push, true);
      else releaseThinking();
      setSendLanding(false);
    });
  }, [lastUserId, moveTo, endOffset, reveal, releaseThinking]);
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
        : revealed.get() &&
          chatContentIsVisible(
            content.get(),
            viewport.get(),
            scrollOffset.get(),
            Math.max(
              0,
              insetHeight.get() + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
            ),
            END_SLACK,
          ),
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
      const far = latestButtonVisible(
        distance,
        farFromLatestNow.get() || batchOverflow.get(),
        LATEST_SHOW_DISTANCE,
        LATEST_HIDE_DISTANCE,
      );
      if (far === farFromLatestNow.get()) return;
      farFromLatestNow.set(far);
      scheduleOnRN(setFarFromLatest, far);
      scheduleOnRN(diag, "chat.latestButton", {
        shown: far,
        distance: Math.round(distance),
        batch: batchOverflow.get(),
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
  // Diagnostics: one-frame offset jumps of 40pt or more that no finger made, with the sizes that
  // moved and whether one of our springs or the keyboard was running.
  useAnimatedReaction(
    () => ({ y: scrollOffset.get(), c: content.get(), k: keyboardHeight.get(), i: insetHeight.get() }),
    (now, before) => {
      if (!before || !revealed.get() || dragging.get()) return;
      if (Math.abs(now.y - before.y) < 40) return;
      // A long glide of ours moves this far by itself; it counts only when a size changed with it.
      if (moving.get() && now.c === before.c && now.i === before.i) return;
      scheduleOnRN(diag, "chat.offsetJump", {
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
  const leaveForLatest = useCallback(() => {
    if (reducedMotion || !shown.current) return;
    swapPending.current = true;
    swapping.set(true);
    const out = { duration: LATEST_SWAP_OUT_MS, easing: CHAT_EASE_IN_OUT, reduceMotion: ReduceMotion.System };
    swapOpacity.set(withTiming(0, out));
    swapShift.set(withTiming(-LATEST_SWAP_SHIFT, out));
    if (swapTimer.current !== null) clearTimeout(swapTimer.current);
    swapTimer.current = setTimeout(() => swapIn(swapShift.get()), LATEST_SWAP_GIVE_UP_MS);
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
  const stayForLatest = useCallback(() => {
    if (swapPending.current) swapIn(swapShift.get());
  }, [swapIn, swapShift]);
  useEffect(
    () => () => {
      if (swapTimer.current !== null) clearTimeout(swapTimer.current);
      if (swapFrame.current !== null) cancelAnimationFrame(swapFrame.current);
    },
    [],
  );
  const sendHoldTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const beginSend = useCallback(() => {
    sendPinned.current = true;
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
    });
    setFollowing(true);
    interrupted.set(false);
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
    }, SEND_LIFT_HOLD_MS);
  }, [endOffset, interrupted, keyboardHeight, scrollOffset, setFollowing, sendHold]);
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
  const drags = useRef(0);
  const onScrollBeginDrag = useCallback(() => {
    dragFrom.current = { offset: scrollOffset.get(), following: followLatest.current };
    diag("chat.drag", {
      offset: Math.round(scrollOffset.get()),
      following: followLatest.current,
      moving: moving.get(),
    });
    interrupt();
    drags.current += 1;
    dragging.set(true);
    setOpeningFollow(false);
    leaveLatest();
    reveal();
    cancelSend();
  }, [interrupt, leaveLatest, reveal, cancelSend, dragging, moving, scrollOffset]);
  const openAt = useCallback(
    async (rowId: string, unread = false, place?: number): Promise<void> => {
      interrupt();
      setOpeningFollow(false);
      setPinnedToLatest(false);
      dragFrom.current = null;
      sendPinned.current = false;
      if (unread) setFollowing(false);
      else leaveLatest();
      const startDrags = drags.current;
      let viewOffset = place ?? header + FOCUS_GAP;
      let shown: number | null = null;
      try {
        for (let attempt = 0; attempt < FOCUS_PLACE_ATTEMPTS; attempt += 1) {
          const list = listRef.current;
          if (!list || drags.current !== startDrags) break;
          const index = list.getState().indexByKey(rowId);
          if (index === undefined) {
            await afterLayout();
            continue;
          }
          await list.scrollToIndex({ index, viewOffset, animated: false });
          await afterLayout();
          const state = listRef.current?.getState();
          if (!state) break;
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
        // Unread messages shorter than the room under the New line can't bring it to the top. They
        // open at the end, with the line in view, and the list keeps following it.
        const list = listRef.current;
        const state = unread ? list?.getState() : undefined;
        if (list && state && drags.current === startDrags && state.scroll >= endOffset() - END_SLACK) {
          await list.scrollToOffset({ offset: endOffset(), animated: false });
          await afterLayout();
        }
      } catch {}
      diag("chat.openAt", {
        row: rowId.slice(0, 8),
        unread,
        place: place === undefined ? null : Math.round(place),
        landed: shown === null ? null : Math.round(shown),
        dragged: drags.current !== startDrags,
      });
      reveal();
      const state = unread && drags.current === startDrags ? listRef.current?.getState() : undefined;
      if (state) {
        resumeTouch();
        followFrom(state.scroll);
      }
    },
    [interrupt, resumeTouch, leaveLatest, header, reveal, followFrom, setFollowing, endOffset],
  );
  const returnToLatest = useCallback(
    (pin = false) => {
      interrupted.set(false);
      growth.current = pin;
      diag("chat.returnToLatest", { pin });
      setFollowing(true);
      setPinnedToLatest(pin);
      setLatestGeneration((generation) => generation + 1);
    },
    [interrupted, setFollowing],
  );
  const onScrollEndDrag = useCallback(
    (event: { nativeEvent: Pick<NativeScrollEvent, "contentOffset"> }) => {
      resumeTouch();
      dragging.set(false);
      followFrom(event.nativeEvent.contentOffset.y);
    },
    [resumeTouch, followFrom, dragging],
  );
  const scrollToLatest = useCallback(() => {
    resumeTouch();
    growth.current = true;
    setFollowing(true);
    void listRef.current?.scrollToEnd({ animated: !reducedMotion });
  }, [reducedMotion, resumeTouch, setFollowing]);
  const pinToLatest = useCallback(() => {
    setPinnedToLatest(false);
    scrollToLatest();
  }, [scrollToLatest]);
  // readFromIds are where reading may start, in order: the row with the New line when it is in the
  // batch, then the first bubble of replies that keep coming one after another. When the rows from
  // there are taller than the room, that row reaches the top and the list stops. Without one the
  // list follows the end.
  const followArrival = useCallback(
    (firstNewId: string, readFromIds: readonly string[]) => {
      if (arrivalFrame.current !== null) return;
      const following = atLatestNow.current || growth.current || sendPinned.current;
      if (!shown.current || pending.current || !followLatest.current || !following) return;
      const startDrags = drags.current;
      let frames = 0;
      arrivalFrame.current = requestAnimationFrame(function place() {
        arrivalFrame.current = null;
        const list = listRef.current;
        const state = list?.getState();
        if (!list || !state || pending.current || !followLatest.current || drags.current !== startDrags) return;
        const index = state.indexByKey(firstNewId);
        if (index === undefined) {
          if (++frames < ARRIVAL_MEASURE_FRAMES) arrivalFrame.current = requestAnimationFrame(place);
          return;
        }
        const arrivedSizes = state.data
          .slice(index)
          .map((_row, offset): number | undefined => state.sizeAtIndex(index + offset));
        const measured = arrivedSizes.every((size) => size !== undefined);
        frames += 1;
        if (frames < 3 || (!measured && frames < ARRIVAL_MEASURE_FRAMES)) {
          arrivalFrame.current = requestAnimationFrame(place);
          return;
        }
        // Where the rows are laid out, from the list itself: a row still rising or filling in draws
        // away from its place, but its place doesn't move. positionAtIndex excludes list padding and
        // the history header.
        const topOf = (key: string, at: number) => {
          const anchor = list.anchorVisibleContent({ key, hold: false });
          return anchor ? state.scroll - anchor.offset : state.positionAtIndex(at) + header;
        };
        const first = topOf(firstNewId, index);
        if (!Number.isFinite(first)) return;
        // Reading starts at the first of the candidates that is still below the top of the view. One
        // that has already gone past it was read, or followed while it grew.
        const top = header + FOCUS_GAP;
        let readFrom: number | undefined;
        for (const id of readFromIds) {
          const at = state.indexByKey(id);
          const anchor = at === undefined ? Number.NaN : topOf(id, at);
          if (Number.isFinite(anchor) && anchor - top > state.scroll) {
            readFrom = anchor;
            break;
          }
        }
        // Native content-size callbacks can trail measured rows by a frame. Compute
        // the batch height from those rows, not an earlier footer or estimated size.
        const m = measurements.current;
        const room =
          m.viewport - m.composer - keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset);
        const end =
          measured && arrivedSizes.length >= 3
            ? first + arrivedSizes.reduce<number>((sum, size) => sum + (size ?? 0), 0) - room
            : endOffset();
        // A single reply keeps the list on the end however tall it is, like a messenger.
        if (readFrom === undefined) {
          diag("chat.arrival", { mode: "end", scroll: Math.round(state.scroll), end: Math.round(endOffset()), frames });
          growth.current = true;
          batchOverflow.set(false);
          moveTo(Math.max(state.scroll, endOffset()), CHAT_SPRING.push);
          return;
        }
        const target = arrivalDestination(measured ? end : Number.POSITIVE_INFINITY, readFrom, top);
        const fits = measured && end - target <= END_SLACK;
        diag("chat.arrival", {
          mode: fits ? "fit" : "stop",
          scroll: Math.round(state.scroll),
          readFrom: Math.round(readFrom),
          target: Math.round(target),
          end: Math.round(end),
          room: Math.round(room),
          measured,
          frames,
        });
        growth.current = fits;
        // A stopped batch can hide the last row even inside the normal show threshold.
        batchOverflow.set(!fits);
        if (!fits) {
          // Stopped at the first bubble, the list stays there while the rest arrives, also after a send.
          sendPinned.current = false;
          leaveLatest();
        }
        // A reply moves the list on the send's curve, whether it comes alone or in a batch.
        moveTo(Math.max(state.scroll, target), CHAT_SPRING.push);
      });
    },
    [batchOverflow, header, moveTo, endOffset, leaveLatest, keyboardDismissed, keyboardHeight, keyboardOffset],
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
      followsEnd: (requiredInputId !== null && followingEnd) || (openingFollow && !holdOpening) || pinnedToLatest,
      scrollOffset,
      moving,
      dragging,
      atEnd,
      historyStyle,
      scrollViewRef,
      interrupt,
      resumeTouch,
      onListReady,

      onViewportLayout,
      onContentSizeChange,
      onComposerLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      beginSend,
      cancelSend,
      scrollToLatest,
      pinToLatest,
      followArrival,
      openAt,
      returnToLatest,
      leaveForLatest,
      stayForLatest,
      swapShift,
      latestGeneration,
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
      followingEnd,
      requiredInputId,
      openingFollow,
      pinnedToLatest,
      scrollOffset,
      moving,
      dragging,
      atEnd,
      historyStyle,
      scrollViewRef,
      interrupt,
      resumeTouch,
      onListReady,

      onViewportLayout,
      onContentSizeChange,
      onComposerLayout,
      onScrollBeginDrag,
      onScrollEndDrag,
      beginSend,
      cancelSend,
      scrollToLatest,
      pinToLatest,
      followArrival,
      openAt,
      returnToLatest,
      leaveForLatest,
      stayForLatest,
      swapShift,
      latestGeneration,
    ],
  );
}

export type ChatMotion = ReturnType<typeof useChatMotion>;
