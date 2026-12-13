import type { MorphRect } from "./reply-morph";

// A waiting row's status surface is handed to the reply that takes over from it. Its place is
// measured on the UI runtime and read there a frame or so later, so it is named by the task it was
// measured for: a reply never grows out of the place of an earlier task, another speaker or
// another chat.
export type PillSlot = { token: string; rect: MorphRect | null };
// One slot for each speaker's row, on the UI runtime.
export type PillSlots = Record<string, PillSlot>;
// What a leaving row offers on the JS side. One reply claims it while it renders, takes it once it
// is mounted, and nothing takes it again. `until` is set once the row stops offering it.
export type PillOffer = { key: string; token: string; taken: boolean; claimant: string | null; until: number | null };
// The task a row stands for, numbered for as long as the row can tell it is the same one.
export type PillTask = { serial: number; turnId: string | undefined; leaving: boolean };

export function pillToken(room: string, speaker: string, serial: number): string {
  return JSON.stringify([room, speaker, serial]);
}

// A row can outlive its task: the same agent starts another turn before the row is let go. Another
// turn id is another task. A turn's id can come after its wait began and go before the row does, so
// a missing id says nothing by itself; a row that waits again after it was leaving stands for a new
// task unless it names the turn it had.
export function pillTask(
  kept: PillTask | null,
  turnId: string | undefined,
  leaving: boolean,
  issue: () => number,
): PillTask {
  const same = turnId !== undefined && turnId === kept?.turnId;
  const other = turnId !== undefined && kept?.turnId !== undefined && !same;
  if (!kept || other || (kept.leaving && !leaving && !same)) return { serial: issue(), turnId, leaving };
  const named = turnId ?? kept.turnId;
  return named === kept.turnId && leaving === kept.leaving ? kept : { serial: kept.serial, turnId: named, leaving };
}

// A new task's slot starts empty, so the place of the task before can't be read as its own.
export function openPillSlot(slots: PillSlots, key: string, token: string): PillSlots {
  "worklet";
  return slots[key]?.token === token ? slots : { ...slots, [key]: { token, rect: null } };
}

// A measure that comes late from another task finds its slot gone and is dropped.
export function storePillRect(slots: PillSlots, key: string, token: string, rect: MorphRect): PillSlots {
  "worklet";
  return slots[key]?.token === token ? { ...slots, [key]: { token, rect } } : slots;
}

export function pillRectFor(slots: PillSlots, key: string, token: string): MorphRect | null {
  "worklet";
  const slot = slots[key];
  return slot && slot.token === token ? slot.rect : null;
}

// Once its reply has the place, or its row has been gone for a while.
export function closePillSlot(slots: PillSlots, key: string, token: string): PillSlots {
  "worklet";
  if (slots[key]?.token !== token) return slots;
  const rest: PillSlots = {};
  for (const other in slots) {
    const slot = slots[other];
    if (other !== key && slot) rest[other] = slot;
  }
  return rest;
}

// A row offers its surface again when its words change. Within one task that is the same offer: a
// surface already claimed or taken stays so.
export function offerPill<Pill extends PillOffer>(entries: Map<string, Pill>, pill: Pill): Pill {
  const kept = entries.get(pill.key);
  if (!kept || kept.token !== pill.token) {
    entries.set(pill.key, pill);
    return pill;
  }
  return Object.assign(kept, pill, { taken: kept.taken, claimant: kept.claimant, until: null });
}

// The row stopped offering. Its reply may still be on its way for a moment.
export function retirePill(pill: PillOffer, now: number, keep: number): void {
  pill.until = now + keep;
}

// Asked while a reply renders, which can happen more than once and for several replies in one pass:
// the first to ask gets the surface, and asking again gives that same reply the same answer.
export function claimPill<Pill extends PillOffer>(
  entries: Map<string, Pill>,
  key: string,
  claimant: string,
  now: number,
): Pill | null {
  const pill = entries.get(key);
  if (!pill) return null;
  if (pill.until !== null && now > pill.until) {
    entries.delete(key);
    return null;
  }
  if (pill.taken || (pill.claimant !== null && pill.claimant !== claimant)) return null;
  pill.claimant = claimant;
  return pill;
}

export function expirePill<Pill extends PillOffer>(
  entries: Map<string, Pill>,
  key: string,
  token: string,
  now: number,
): boolean {
  const pill = entries.get(key);
  if (!pill || pill.token !== token || pill.until === null || now < pill.until) return false;
  entries.delete(key);
  return true;
}
