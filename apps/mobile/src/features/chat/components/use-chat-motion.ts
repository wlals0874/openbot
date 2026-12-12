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
import { useReducedMotion } from "@/shared/lib/motion";
import { isAndroid } from "@/shared/lib/platform";
import { arrivalDestination, latestButtonVisible } from "../model/chat-arrival-policy";
import { chatContentIsVisible } from "../model/chat-layout";
import { CHAT_MOTION, LATEST_HIDE_DISTANCE, LATEST_SHOW_DISTANCE } from "../model/chat-motion-tokens";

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
const LEAVE_END_DELAY_MS = 250;
const AT_END_SLACK = 16;
const LANDING_FALLBACK_MS = 1000;
const SEND_SETTLE_FALLBACK_MS = 1000;
const ARRIVAL_MEASURE_FRAMES = 30;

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
  const pending = useRef<{ baseline: string | null } | null>(null);
  const followLatest = useRef(true);
  const [keyboardLiftBehavior, setKeyboardLiftBehavior] = useState<"whenAtEnd" | "never">("whenAtEnd");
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

  const leaveLatestTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const leaveEndTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reachLatestFrame = useRef<number | null>(null);
  const reachEndFrame = useRef<number | null>(null);
  const updateAtLatest = useCallback((visible: boolean) => {
    if (leaveLatestTimer.current !== null) clearTimeout(leaveLatestTimer.current);
    leaveLatestTimer.current = null;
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
    leaveLatestTimer.current = setTimeout(() => {
      leaveLatestTimer.current = null;
      atLatestNow.current = false;
      setAtLatest(false);
    }, LEAVE_END_DELAY_MS);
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
      if (leaveEndTimer.current !== null) clearTimeout(leaveEndTimer.current);
      leaveEndTimer.current = null;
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
      leaveEndTimer.current = setTimeout(() => {
        leaveEndTimer.current = null;

        setAtScrollEnd(false);
      }, LEAVE_END_DELAY_MS);
    },
    [reachScrollEnd],
  );
  const reveal = useCallback(() => {
    if (shown.current) return;
    shown.current = true;
    // The at-end reaction reports a frame after the reveal, so start from where the list
    // already sits; otherwise the latest button flashes on a chat that opened at its end.
    const state = listRef.current?.getState();
    if (state && state.distanceFromEnd <= AT_END_SLACK) reachScrollEnd();
    revealed.set(true);
    setHistoryVisible(true);
  }, [revealed, reachScrollEnd]);
  useEffect(
    () => () => {
      if (leaveLatestTimer.current !== null) clearTimeout(leaveLatestTimer.current);
      if (leaveEndTimer.current !== null) clearTimeout(leaveEndTimer.current);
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
  // A single scroll animation owns the offset while content grows. Retarget the running
  // curve without another ease-in when a second send arrives before the first settles.
  const scrollViewRef = useAnimatedRef<ScrollView>();
  const position = useSharedValue(0);
  const moving = useSharedValue(false);
  const interrupted = useSharedValue(false);
  const growth = useRef(false);
  const sendUntil = useRef(0);
  const moveTo = useCallback(
    (target: number, duration: number) => {
      scheduleOnUI(() => {
        "worklet";
        if (interrupted.get() || dragging.get()) return;
        const continuing = moving.get();
        if (!continuing) position.set(scrollOffset.get());
        if (Math.abs(target - position.get()) < 0.5) return;
        moving.set(true);
        position.set(
          withTiming(
            target,
            {
              duration,
              easing: continuing ? Easing.out(Easing.quad) : Easing.inOut(Easing.quad),
              reduceMotion: reducedMotion ? ReduceMotion.Always : ReduceMotion.System,
            },
            (finished) => {
              if (!finished) return;
              if (!interrupted.get()) scrollTo(scrollViewRef, 0, target, false);
              moving.set(false);
            },
          ),
        );
      });
    },
    [dragging, interrupted, moving, position, reducedMotion, scrollOffset, scrollViewRef],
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
  const onContentSizeChange = useCallback(
    (_width: number, height: number) => {
      const previous = measurements.current.content;
      measurements.current.content = height;
      content.set(height);
      if (
        !shown.current ||
        !followLatest.current ||
        !growth.current ||
        height <= previous ||
        pending.current ||
        arrivalFrame.current !== null
      )
        return;
      moveTo(endOffset(), Date.now() < sendUntil.current ? CHAT_MOTION.sendPush : CHAT_MOTION.streamGrow);
    },
    [content, endOffset, moveTo],
  );
  const onComposerLayout = useCallback(
    (event: Pick<LayoutChangeEvent, "nativeEvent">) => {
      const height = event.nativeEvent.layout.height + 20;
      measurements.current.composer = height;
      composerHeight.set(height);
    },
    [composerHeight],
  );
  useLayoutEffect(() => {
    if (!pending.current || !lastUserId || lastUserId === pending.current.baseline) return;
    pending.current = null;
    growth.current = true;
    sendUntil.current = Date.now() + CHAT_MOTION.sendPush;
    setSendSettling(false);
    reveal();
    landedSend.current = landingSend.current;
    if (arrivalFrame.current !== null) cancelAnimationFrame(arrivalFrame.current);
    arrivalFrame.current = requestAnimationFrame(() => {
      arrivalFrame.current = null;
      if (followLatest.current) moveTo(endOffset(), CHAT_MOTION.sendPush);
      setSendLanding(false);
    });
  }, [lastUserId, moveTo, endOffset, reveal]);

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
      if (visible !== previous) scheduleOnRN(updateAtLatest, visible);
    },
  );
  useAnimatedReaction(
    () =>
      revealed.get() &&
      chatContentIsVisible(
        content.get(),
        viewport.get(),
        scrollOffset.get(),
        Math.max(
          0,
          composerHeight.get() + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
        ),
        AT_END_SLACK,
      ),
    (atEnd, previous) => {
      if (atEnd !== previous) scheduleOnRN(updateAtScrollEnd, atEnd);
    },
  );
  // The latest button shows once the end is well out of reach and hides only when it is close again.
  useAnimatedReaction(
    () =>
      revealed.get() && !moving.get()
        ? content.get() -
          scrollOffset.get() -
          viewport.get() +
          Math.max(
            0,
            composerHeight.get() + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
          )
        : 0,
    (distance) => {
      const far = latestButtonVisible(
        distance,
        farFromLatestNow.get() || batchOverflow.get(),
        LATEST_SHOW_DISTANCE,
        LATEST_HIDE_DISTANCE,
      );
      if (far === farFromLatestNow.get()) return;
      farFromLatestNow.set(far);
      scheduleOnRN(setFarFromLatest, far);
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
  const historyStyle = useAnimatedStyle(() => ({
    opacity: withTiming(revealed.get() ? 1 : 0, { duration: 150, reduceMotion: ReduceMotion.System }),
  }));
  const beginSend = useCallback(() => {
    setOpeningFollow(false);
    setPinnedToLatest(false);
    followLatest.current = true;
    interrupted.set(false);
    setKeyboardLiftBehavior("whenAtEnd");
    pending.current = { baseline: current.current.lastUserId };
    setSendSettling(true);
    landingSend.current += 1;
    setSendLanding(true);
  }, [interrupted]);
  const cancelSend = useCallback(() => {
    pending.current = null;
    growth.current = false;
    setSendSettling(false);
    setSendLanding(false);
  }, []);
  const leaveLatest = useCallback(() => {
    setUserScrolled(true);
    setPinnedToLatest(false);
    followLatest.current = false;
    setKeyboardLiftBehavior("never");
  }, []);
  const followFrom = useCallback(
    (scrollY: number) => {
      const m = measurements.current;
      followLatest.current = chatContentIsVisible(
        m.content,
        m.viewport,
        scrollY,
        m.composer + keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset),
      );
      setKeyboardLiftBehavior(followLatest.current ? "whenAtEnd" : "never");
    },
    [keyboardHeight, keyboardOffset, keyboardDismissed],
  );
  const drags = useRef(0);
  const onScrollBeginDrag = useCallback(() => {
    interrupt();
    drags.current += 1;
    dragging.set(true);
    setOpeningFollow(false);
    leaveLatest();
    reveal();
    cancelSend();
  }, [interrupt, leaveLatest, reveal, cancelSend, dragging]);
  const openAt = useCallback(
    async (rowId: string, unread = false, place?: number): Promise<void> => {
      interrupt();
      setOpeningFollow(false);
      setPinnedToLatest(false);
      if (unread) {
        followLatest.current = false;
        setKeyboardLiftBehavior("never");
      } else leaveLatest();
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
          const anchor = list.anchorVisibleContent({ key: rowId, hold: false });
          const next = anchor ? -anchor.offset : state.positionAtIndex(resolved) + header - state.scroll;
          if (place !== undefined) {
            // A remembered place is measured from the viewport top, which the list's index offset
            // doesn't match exactly, so steer by what actually landed.
            if (Math.abs(next - place) <= FOCUS_PLACE_TOLERANCE) break;
            viewOffset += place - next;
            continue;
          }
          if (shown !== null && Math.abs(next - shown) <= FOCUS_PLACE_TOLERANCE) break;
          shown = next;
        }
      } catch {}
      reveal();
      const state = unread && drags.current === startDrags ? listRef.current?.getState() : undefined;
      if (state) {
        resumeTouch();
        followFrom(state.scroll);
      }
    },
    [interrupt, resumeTouch, leaveLatest, header, reveal, followFrom],
  );
  const returnToLatest = useCallback(
    (pin = false) => {
      interrupted.set(false);
      growth.current = pin;
      followLatest.current = true;
      setPinnedToLatest(pin);
      setKeyboardLiftBehavior("whenAtEnd");
      setLatestGeneration((generation) => generation + 1);
    },
    [interrupted],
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
    followLatest.current = true;
    setKeyboardLiftBehavior("whenAtEnd");
    void listRef.current?.scrollToEnd({ animated: !reducedMotion });
  }, [reducedMotion, resumeTouch]);
  const pinToLatest = useCallback(() => {
    setPinnedToLatest(false);
    scrollToLatest();
  }, [scrollToLatest]);
  const followArrival = useCallback(
    (firstNewId: string) => {
      if (arrivalFrame.current !== null) return;
      const following = atLatestNow.current || growth.current;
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
        // positionAtIndex excludes list padding and the history header.
        const anchor = list.anchorVisibleContent({ key: firstNewId, hold: false });
        const first = anchor ? state.scroll - anchor.offset : state.positionAtIndex(index) + header;
        if (!Number.isFinite(first)) return;
        // Native content-size callbacks can trail measured rows by a frame. Compute
        // the batch height from those rows, not an earlier footer or estimated size.
        const m = measurements.current;
        const room =
          m.viewport - m.composer - keyboardObstruction(keyboardDismissed.get(), keyboardHeight.get(), keyboardOffset);
        const end =
          measured && arrivedSizes.length >= 3
            ? first + arrivedSizes.reduce<number>((sum, size) => sum + (size ?? 0), 0) - room
            : endOffset();
        const target = arrivalDestination(measured ? end : Number.POSITIVE_INFINITY, first, header + FOCUS_GAP);
        const fits = measured && end - target <= AT_END_SLACK;
        growth.current = fits;
        // A stopped batch can hide the last row even inside the normal show threshold.
        batchOverflow.set(!fits);
        if (!fits) leaveLatest();
        moveTo(Math.max(state.scroll, target), arrivedSizes.length >= 3 ? CHAT_MOTION.batch : CHAT_MOTION.replyMorph);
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
      composerHeight,
      composerStyle,
      keyboardHeight,
      keyboardProgress,
      keyboardLiftBehavior,
      followsEnd:
        (requiredInputId !== null && keyboardLiftBehavior === "whenAtEnd") ||
        (openingFollow && !holdOpening) ||
        pinnedToLatest,
      scrollOffset,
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
      composerHeight,
      composerStyle,
      keyboardHeight,
      keyboardProgress,
      keyboardLiftBehavior,
      requiredInputId,
      openingFollow,
      pinnedToLatest,
      scrollOffset,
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
      latestGeneration,
    ],
  );
}

export type ChatMotion = ReturnType<typeof useChatMotion>;
