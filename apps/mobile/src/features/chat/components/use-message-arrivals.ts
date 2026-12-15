import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChatMessage } from "@/features/chat/model/chat-messages";
import { arrivalDelay } from "../model/chat-arrival-policy";

const ENTRANCE_FRESH_MS = 3000;

interface ArrivalSnapshot {
  agentId: string;
  messages: readonly ChatMessage[];
  enabled: boolean;
  arriving: ReadonlySet<string>;
  arrivedAt: ReadonlyMap<string, number>;
  entered: Set<string>;
  delays: Map<string, number>;
  grouped: Set<string>;
}

interface ArrivalEntrances {
  fresh: (id: string) => boolean;
  delay: (id: string) => number;
  played: (id: string) => void;
}

function firstArrivals(agentId: string, messages: readonly ChatMessage[], enabled: boolean): ArrivalSnapshot {
  return {
    agentId,
    messages,
    enabled,
    arriving: new Set(),
    arrivedAt: new Map(),
    entered: new Set(),
    delays: new Map(),
    grouped: new Set(),
  };
}

function nextArrivals(
  snapshot: ArrivalSnapshot,
  agentId: string,
  messages: readonly ChatMessage[],
  enabled: boolean,
  now: number,
): ArrivalSnapshot {
  if (snapshot.agentId === agentId && snapshot.enabled === enabled && snapshot.messages === messages) return snapshot;
  const sameAgent = snapshot.agentId === agentId;
  const arriving = new Set<string>();
  if (enabled && snapshot.enabled && sameAgent) {
    const previous = snapshot.messages;
    let byId: Map<string, ChatMessage> | undefined;
    const previousThinking = previous.findLast((item) => item.kind === "thinking");
    const newestStep = previousThinking?.kind === "thinking" ? previousThinking.steps.at(-1)?.id : undefined;
    const previousTail = previous.at(-1)?.id;
    const tailIndex = !previousTail
      ? -1
      : messages[previous.length - 1]?.id === previousTail
        ? previous.length - 1
        : messages.findIndex((message) => message.id === previousTail);
    for (const [index, message] of messages.entries()) {
      let old = previous[index];
      if (old?.id !== message.id) {
        if (!byId) byId = new Map(previous.map((item) => [item.id, item]));
        old = byId.get(message.id);
      }
      if (
        snapshot.arriving.has(message.id) ||
        (old?.kind === "message" && old.streaming && message.kind === "message" && message.status === "completed") ||
        ((previous.length === 0 || (tailIndex >= 0 && index > tailIndex)) && !old) ||
        (!old && message.kind === "message" && message.progress && message.id === newestStep)
      )
        arriving.add(message.id);
    }
  }
  const kept =
    arriving.size === snapshot.arriving.size && [...arriving].every((id) => snapshot.arriving.has(id))
      ? snapshot.arriving
      : arriving;
  const arrivedAt = new Map<string, number>();
  for (const id of kept) arrivedAt.set(id, (sameAgent ? snapshot.arrivedAt.get(id) : undefined) ?? now);
  const delays = new Map<string, number>();
  const fresh = [...kept].filter((id) => !snapshot.arriving.has(id));
  for (const id of kept) delays.set(id, snapshot.delays.get(id) ?? 0);
  for (const [index, id] of fresh.entries()) delays.set(id, arrivalDelay(index, fresh.length));
  const grouped = new Set([...kept].filter((id) => snapshot.grouped.has(id)));
  if (fresh.length >= 3) for (const id of fresh) grouped.add(id);
  return {
    grouped,
    delays,
    agentId,
    messages,
    enabled,
    arriving: kept,
    arrivedAt,
    entered: sameAgent ? snapshot.entered : new Set(),
  };
}

function entranceFresh(snapshot: ArrivalSnapshot, id: string, now: number): boolean {
  if (!snapshot.arriving.has(id) || snapshot.entered.has(id)) return false;
  const at = snapshot.arrivedAt.get(id);
  return at !== undefined && now - at < ENTRANCE_FRESH_MS;
}

export function useMessageArrivals(agentId: string, messages: ChatMessage[], enabled: boolean) {
  const kept = useRef<ArrivalSnapshot | null>(null);
  const snapshot = kept.current
    ? nextArrivals(kept.current, agentId, messages, enabled, Date.now())
    : firstArrivals(agentId, messages, enabled);
  kept.current = snapshot;
  const entrances = useMemo<ArrivalEntrances>(
    () => ({
      fresh: (id) => (kept.current ? entranceFresh(kept.current, id, Date.now()) : false),
      delay: (id) => kept.current?.delays.get(id) ?? 0,
      played: (id) => {
        kept.current?.entered.add(id);
      },
    }),
    [],
  );
  // Grouped replies enter as whole bubbles. Starting a separate word clock for
  // each makes every row measure as a blank line when the batch is placed.
  const arriving = useMemo(
    () =>
      snapshot.grouped.size
        ? new Set([...snapshot.arriving].filter((id) => !snapshot.grouped.has(id)))
        : snapshot.arriving,
    [snapshot],
  );
  return { arriving, entrances };
}

export const ArrivalEntrancesContext = createContext<ArrivalEntrances | null>(null);

export function useArrivalEntrance(id: string, arriving: boolean) {
  const entrances = useContext(ArrivalEntrancesContext);
  const [entrance] = useState(() => entrances?.fresh(id) ?? arriving);
  useEffect(() => {
    if (entrance) entrances?.played(id);
  }, [entrance, entrances, id]);
  return { entrance, delay: entrances?.delay(id) ?? 0 };
}

// Commit the previous list once with the arrival observer enabled. Releasing in the next
// frame makes a resume append visible to the observer even if sync and activation coincide.
// While the app reconnects or catches up after a long time away (`waiting`), the list holds for up
// to 6s from the return, so the replies come in at once and rise instead of appearing unanimated.
const AWAY_HOLD_MS = 1500;
const CATCH_UP_HOLD_MS = 6000;

export function useMessagesHeldWhileAway(
  key: string,
  messages: ChatMessage[],
  away: boolean,
  watching: boolean,
  sending: boolean,
  waiting = false,
) {
  const previous = useRef<{ key: string; rows: ChatMessage[] } | null>(null);
  const [expired, setExpired] = useState(false);
  const [armed, setArmed] = useState(false);
  const back = useRef(Date.now());
  useEffect(() => {
    if (!away) back.current = Date.now();
  }, [away]);
  const kept = previous.current?.key === key ? previous.current.rows : null;
  const holding = !!kept && !sending && (away || (!expired && (!watching || armed)));
  useEffect(() => {
    if (away || !watching) setArmed(true);
    if (away || watching) setExpired(false);
    if (!holding && (watching || sending || kept)) previous.current = { key, rows: messages };
  }, [key, messages, away, watching, holding, sending, kept]);
  useEffect(() => {
    if (away || !armed) return;
    if (watching) {
      const frame = requestAnimationFrame(() => setArmed(false));
      return () => cancelAnimationFrame(frame);
    }
    const limit = waiting ? CATCH_UP_HOLD_MS : AWAY_HOLD_MS;
    const timer = setTimeout(() => setExpired(true), Math.max(0, limit - (Date.now() - back.current)));
    return () => clearTimeout(timer);
  }, [away, armed, watching, waiting]);
  return holding ? kept : messages;
}

// Replies that came in while the app was away land as the list catches up on return. Those rise from
// the composer as plain arrivals: no waiting row or pill is left on screen for them to grow out of.
const RESUME_SETTLE_MS = 2500;
export const ResumeArrivalContext = createContext(false);

// The window opens only when the app itself comes back to the foreground. Coming back from a screen
// over the chat, or a connection that drops for a moment, has nothing to catch up on, and replies
// then keep their usual entrance and placement. While open it gives when the app went away, so a
// list touched since is told apart from one left as it was.
export function useResumeWindow(active: boolean, catchingUp: boolean): number | null {
  const [open, setOpen] = useState(false);
  const wasActive = useRef(active);
  const awayAt = useRef(0);
  useEffect(() => {
    if (active && !wasActive.current) setOpen(true);
    if (!active) awayAt.current = Date.now();
    wasActive.current = active;
  }, [active]);
  useEffect(() => {
    if (!open || catchingUp) return;
    const timer = setTimeout(() => setOpen(false), RESUME_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [open, catchingUp]);
  return open || (active && !wasActive.current) ? awayAt.current : null;
}
