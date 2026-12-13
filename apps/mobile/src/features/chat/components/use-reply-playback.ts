import { useEffect, useRef, useState } from "react";
import { perfMarks } from "@/features/screen-metrics/perf-marks";
import { diag } from "@/shared/lib/diag-log";
import { CHAT_MOTION } from "../model/chat-motion-tokens";
import { REPLY_CATCH_UP_STEP_MS, replyCatchUpStep } from "../model/reply-catch-up";
import type { createReplyReveal } from "../model/reply-reveal";
import { REPLY_FLUSH_AFTER_MS, replyFlushes, replyWordDelay } from "../model/reply-reveal";

export interface ReplyPlayback {
  progress: Map<string, number>;
  id: string;
  enabled: boolean;
  active: boolean;
  paused: boolean;
  revealed: boolean;
  complete: boolean;
  onWord: (word: string, index: number) => void;
  onFlush: () => void;
  onComplete: () => void;
}

const REVEAL_STEP_MS = 100;
const STREAM_BACKLOG_WORDS = 8;
const FOLLOW_WORD_TICKS = 3;

function revealStep(words: readonly string[], from: number) {
  let count = 0;
  let delay = 0;
  let last = "";
  let cue = -1;
  while (from + count < words.length && delay < REVEAL_STEP_MS) {
    last = words[from + count] ?? "";
    if (cue < 0 || cue % 4 !== 0) cue = from + count;
    delay += replyWordDelay(last);
    count += 1;
  }
  return { count, delay, last, cue };
}

function resumable(playback: ReplyPlayback | undefined, total: number) {
  if (!playback?.revealed) return false;
  const position = playback.progress.get(playback.id) ?? 0;
  return position > 0 && position < total;
}

export function useReplyPlayback(plan: ReturnType<typeof createReplyReveal>, playback?: ReplyPlayback, whole = false) {
  const unfinished = resumable(playback, plan.words.length);
  const [resumed, setResumed] = useState(false);
  const enabled = Boolean(playback?.enabled || (playback?.active && (unfinished || resumed)));
  const held = !enabled && Boolean(playback?.paused) && unfinished;
  const [visible, setVisible] = useState(() =>
    playback && (enabled || held) ? (playback.progress.get(playback.id) ?? 0) : plan.words.length,
  );
  const callbacks = useRef(playback);
  const currentPlan = useRef(plan);
  useEffect(() => {
    callbacks.current = playback;
    currentPlan.current = plan;
  }, [playback, plan]);
  const active = Boolean(playback?.active);
  useEffect(() => {
    if (active && unfinished) setResumed(true);
  }, [active, unfinished]);
  const id = playback?.id;
  const progress = playback?.progress;
  useEffect(() => {
    if (enabled || held) return;
    setVisible(plan.words.length);
    if (id && progress) progress.set(id, plan.words.length);
  }, [enabled, held, id, progress, plan.words.length]);
  useEffect(() => {
    if (!enabled || !id || !progress) {
      return;
    }
    let position = progress.get(id) ?? 0;
    let played = false;
    let catchUp = 0;
    let followed = 0;
    let timer: ReturnType<typeof setTimeout>;
    const started = Date.now();
    // Diagnostics: how late each tick fires, which shows a busy JS thread as a stutter in the reply.
    let due = started + 32;
    let lateTotal = 0;
    let ticks = 0;
    const schedule = (ms: number) => {
      due = Date.now() + ms;
      timer = setTimeout(tick, ms);
    };
    const show = (next: number) => {
      position = next;
      progress.set(id, position);
      setVisible(position);
    };
    const tick = () => {
      const words = currentPlan.current.words;
      if (whole) {
        if (position < words.length) {
          played = true;
          show(words.length);
          callbacks.current?.onWord(words[position - 1] ?? "", position - 1);
        } else if (callbacks.current?.complete) {
          if (played) callbacks.current.onComplete();
          setResumed(false);
          return;
        }
        schedule(CHAT_MOTION.streamStep);
        return;
      }
      const late = Date.now() - due;
      ticks += 1;
      lateTotal += Math.max(0, late);
      if (late > 50) diag("reply.late", { late, pos: position, words: words.length, catchUp });
      if (
        !catchUp &&
        callbacks.current?.complete &&
        Date.now() - started >= REPLY_FLUSH_AFTER_MS &&
        replyFlushes(words, position)
      ) {
        catchUp = replyCatchUpStep(words.length - position);
        diag("reply.flush", { pos: position, words: words.length, step: catchUp, after: Date.now() - started });
        callbacks.current.onFlush();
      }
      const behind = words.length - position;
      if (!catchUp && behind > STREAM_BACKLOG_WORDS) {
        played = true;
        show(Math.min(words.length, position + replyCatchUpStep(behind - STREAM_BACKLOG_WORDS / 2)));
        followed += 1;
        if (followed % FOLLOW_WORD_TICKS === 1) callbacks.current?.onWord(words[position - 1] ?? "", position - 1);
        schedule(REPLY_CATCH_UP_STEP_MS);
        return;
      }
      if (catchUp) {
        show(Math.min(words.length, position + catchUp));
        if (position < words.length) schedule(REPLY_CATCH_UP_STEP_MS);
        else {
          diag("reply.done", { words: words.length, ms: Date.now() - started, ticks, late: lateTotal, flushed: true });
          setResumed(false);
        }
        return;
      }
      const word = words[position];
      if (word === undefined) {
        if (callbacks.current?.complete) {
          if (played) {
            diag("reply.done", {
              words: words.length,
              ms: Date.now() - started,
              ticks,
              late: lateTotal,
              flushed: false,
            });
            callbacks.current.onComplete();
          }
          setResumed(false);
          return;
        }
        schedule(32);
        return;
      }
      played = true;
      const step = revealStep(words, position);
      show(position + step.count);
      callbacks.current?.onWord(step.last, step.cue);
      schedule(position < words.length ? step.delay : 180);
    };
    timer = setTimeout(tick, 32);
    return () => clearTimeout(timer);
  }, [enabled, id, progress, whole]);
  const shownWords = enabled || held ? visible : plan.words.length;
  useEffect(() => {
    if (id) perfMarks.replyVisible(id, shownWords, plan.words.length);
  }, [id, shownWords, plan.words.length]);
  return { tokens: plan.at(shownWords), playing: enabled };
}
