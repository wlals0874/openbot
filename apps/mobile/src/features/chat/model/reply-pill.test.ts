import { describe, expect, it } from "vitest";
import {
  claimPill,
  closePillSlot,
  expirePill,
  offerPill,
  openPillSlot,
  type PillOffer,
  type PillSlots,
  type PillTask,
  pillRectFor,
  pillTask,
  pillToken,
  retirePill,
  storePillRect,
} from "./reply-pill";

const FIRST = { x: 64, y: 511, width: 96, height: 30 };
const SECOND = { x: 64, y: 940, width: 120, height: 30 };
const KEEP = 260;

function counter() {
  let issued = 0;
  return () => {
    issued += 1;
    return issued;
  };
}

function offer(key: string, token: string, label = "Thinking"): PillOffer & { label: string } {
  return { key, token, label, taken: false, claimant: null, until: null };
}

describe("reply pill places", () => {
  it("does not give a second task of the same speaker the place measured for the first", () => {
    const first = pillToken("room", "agent", 1);
    const second = pillToken("room", "agent", 2);
    let slots: PillSlots = {};
    slots = openPillSlot(slots, "agent", first);
    slots = storePillRect(slots, "agent", first, FIRST);
    expect(pillRectFor(slots, "agent", first)).toEqual(FIRST);
    // The next task starts, and its surface can't be measured: nothing is stored for it.
    slots = openPillSlot(slots, "agent", second);
    expect(pillRectFor(slots, "agent", second)).toBeNull();
    // The reply of the first task finds nothing either: its place went with the new task.
    expect(pillRectFor(slots, "agent", first)).toBeNull();
  });

  it("drops a measure that comes late from the task before", () => {
    const first = pillToken("room", "agent", 1);
    const second = pillToken("room", "agent", 2);
    let slots = openPillSlot({}, "agent", first);
    slots = openPillSlot(slots, "agent", second);
    slots = storePillRect(slots, "agent", first, FIRST);
    expect(pillRectFor(slots, "agent", second)).toBeNull();
    slots = storePillRect(slots, "agent", second, SECOND);
    slots = storePillRect(slots, "agent", first, FIRST);
    expect(pillRectFor(slots, "agent", second)).toEqual(SECOND);
    expect(pillRectFor(slots, "agent", first)).toBeNull();
  });

  it("stores nothing for a task whose slot was never opened", () => {
    const slots = storePillRect({}, "agent", pillToken("room", "agent", 1), FIRST);
    expect(pillRectFor(slots, "agent", pillToken("room", "agent", 1))).toBeNull();
  });

  it("keeps the place of a task that is opened or measured again", () => {
    const token = pillToken("room", "agent", 1);
    let slots = openPillSlot({}, "agent", token);
    slots = storePillRect(slots, "agent", token, FIRST);
    slots = openPillSlot(slots, "agent", token);
    expect(pillRectFor(slots, "agent", token)).toEqual(FIRST);
    slots = storePillRect(slots, "agent", token, SECOND);
    expect(pillRectFor(slots, "agent", token)).toEqual(SECOND);
  });

  it("keeps speakers apart", () => {
    const one = pillToken("room", "one", 1);
    const two = pillToken("room", "two", 2);
    let slots = openPillSlot({}, "one", one);
    slots = openPillSlot(slots, "two", two);
    slots = storePillRect(slots, "one", one, FIRST);
    expect(pillRectFor(slots, "two", two)).toBeNull();
    expect(pillRectFor(slots, "two", one)).toBeNull();
    expect(pillRectFor(slots, "one", two)).toBeNull();
    slots = storePillRect(slots, "two", two, SECOND);
    expect(pillRectFor(slots, "one", one)).toEqual(FIRST);
    expect(pillRectFor(slots, "two", two)).toEqual(SECOND);
  });

  it("keeps chats apart, even for the same speaker and the same number", () => {
    const here = pillToken("room-a", "agent", 1);
    const there = pillToken("room-b", "agent", 1);
    expect(here).not.toBe(there);
    let slots = openPillSlot({}, "agent", here);
    slots = storePillRect(slots, "agent", here, FIRST);
    expect(pillRectFor(slots, "agent", there)).toBeNull();
    slots = storePillRect(slots, "agent", there, SECOND);
    expect(pillRectFor(slots, "agent", here)).toEqual(FIRST);
    // Names that hold the separator can't be read as another chat's.
    expect(pillToken("a", "b\nc", 1)).not.toBe(pillToken("a\nb", "c", 1));
  });

  it("lets a place go once its reply has it, and takes no measure after that", () => {
    const token = pillToken("room", "agent", 1);
    let slots = openPillSlot({}, "agent", token);
    slots = storePillRect(slots, "agent", token, FIRST);
    // Another task's reply can't let this one go.
    slots = closePillSlot(slots, "agent", pillToken("room", "agent", 2));
    expect(pillRectFor(slots, "agent", token)).toEqual(FIRST);
    slots = closePillSlot(slots, "agent", token);
    expect(pillRectFor(slots, "agent", token)).toBeNull();
    expect(slots).toEqual({});
    slots = storePillRect(slots, "agent", token, FIRST);
    expect(pillRectFor(slots, "agent", token)).toBeNull();
  });
});

describe("reply pill offers", () => {
  it("gives one surface to one reply, however many come together", () => {
    const entries = new Map<string, PillOffer>();
    const pill = offerPill(entries, offer("agent", "t1"));
    expect(claimPill(entries, "agent", "reply-1", 0)).toBe(pill);
    expect(claimPill(entries, "agent", "reply-2", 0)).toBeNull();
    expect(claimPill(entries, "agent", "reply-3", 0)).toBeNull();
    // The same reply asking again, as a second render does, gets the same answer.
    expect(claimPill(entries, "agent", "reply-1", 0)).toBe(pill);
    pill.taken = true;
    expect(claimPill(entries, "agent", "reply-1", 0)).toBeNull();
    expect(claimPill(entries, "agent", "reply-2", 0)).toBeNull();
  });

  it("keeps a task's offer, taken or not, when its words change or it is offered again", () => {
    const entries = new Map<string, PillOffer & { label: string }>();
    const pill = offerPill(entries, offer("agent", "t1", "Thinking"));
    expect(claimPill(entries, "agent", "reply-1", 0)).toBe(pill);
    pill.taken = true;
    retirePill(pill, 100, KEEP);
    const again = offerPill(entries, offer("agent", "t1", "Responding"));
    expect(again).toBe(pill);
    expect(again.label).toBe("Responding");
    expect(again.taken).toBe(true);
    expect(again.until).toBeNull();
    expect(claimPill(entries, "agent", "reply-2", 200)).toBeNull();
  });

  it("offers the next task's surface anew", () => {
    const entries = new Map<string, PillOffer>();
    const first = offerPill(entries, offer("agent", "t1"));
    claimPill(entries, "agent", "reply-1", 0);
    first.taken = true;
    const second = offerPill(entries, offer("agent", "t2"));
    expect(second).not.toBe(first);
    expect(claimPill(entries, "agent", "reply-2", 0)).toBe(second);
  });

  it("gives a reply only its own speaker's surface", () => {
    const entries = new Map<string, PillOffer>();
    const one = offerPill(entries, offer("one", "t1"));
    expect(claimPill(entries, "two", "reply-1", 0)).toBeNull();
    expect(claimPill(entries, "one", "reply-1", 0)).toBe(one);
  });

  it("lets an offer stand a short while after its row stops leaving, then drops it", () => {
    const entries = new Map<string, PillOffer>();
    const pill = offerPill(entries, offer("agent", "t1"));
    retirePill(pill, 1000, KEEP);
    expect(claimPill(entries, "agent", "reply-1", 1000 + KEEP)).toBe(pill);
    const late = new Map<string, PillOffer>();
    retirePill(offerPill(late, offer("agent", "t1")), 1000, KEEP);
    expect(claimPill(late, "agent", "reply-1", 1001 + KEEP)).toBeNull();
    expect(late.size).toBe(0);
  });

  it("clears an offer only when it is that task's and its time is over", () => {
    const entries = new Map<string, PillOffer>();
    const pill = offerPill(entries, offer("agent", "t1"));
    expect(expirePill(entries, "agent", "t1", 5000)).toBe(false);
    retirePill(pill, 1000, KEEP);
    expect(expirePill(entries, "agent", "t2", 5000)).toBe(false);
    expect(expirePill(entries, "agent", "t1", 1000 + KEEP - 1)).toBe(false);
    expect(entries.get("agent")).toBe(pill);
    expect(expirePill(entries, "agent", "t1", 1000 + KEEP)).toBe(true);
    expect(entries.size).toBe(0);
  });
});

describe("reply pill task", () => {
  const step = (kept: PillTask | null, turnId: string | undefined, leaving: boolean, issue: () => number) =>
    pillTask(kept, turnId, leaving, issue);

  it("keeps one number while the row stands for one task", () => {
    const issue = counter();
    // The wait starts before its turn has an id, then gets one, and its reply takes over.
    let task = step(null, undefined, false, issue);
    expect(task.serial).toBe(1);
    task = step(task, "turn-a", false, issue);
    task = step(task, "turn-a", true, issue);
    // The id can be gone before the row is.
    task = step(task, undefined, true, issue);
    // A row that stops leaving within the same turn is still the same task.
    task = step(task, "turn-a", false, issue);
    task = step(task, "turn-a", true, issue);
    expect(task.serial).toBe(1);
    expect(step(task, "turn-a", true, issue)).toBe(task);
  });

  it("takes a new number when the turn changes", () => {
    const issue = counter();
    let task = step(null, "turn-a", false, issue);
    task = step(task, "turn-b", false, issue);
    expect(task.serial).toBe(2);
    // The next turn's id may come after its wait began: the wait is new, the id only names it.
    task = step(task, "turn-b", true, issue);
    task = step(task, undefined, false, issue);
    expect(task.serial).toBe(3);
    task = step(task, "turn-c", false, issue);
    expect(task.serial).toBe(3);
  });

  it("takes a new number for each wait of a row that never has a turn id", () => {
    const issue = counter();
    let task = step(null, undefined, false, issue);
    task = step(task, undefined, true, issue);
    expect(task.serial).toBe(1);
    task = step(task, undefined, false, issue);
    expect(task.serial).toBe(2);
    task = step(task, undefined, true, issue);
    expect(task.serial).toBe(2);
  });

  it("names a place by chat, speaker and task together", () => {
    const issue = counter();
    const first = step(null, "turn-a", false, issue);
    const second = step(first, "turn-b", false, issue);
    let slots = openPillSlot({}, "agent", pillToken("room", "agent", first.serial));
    slots = storePillRect(slots, "agent", pillToken("room", "agent", first.serial), FIRST);
    slots = openPillSlot(slots, "agent", pillToken("room", "agent", second.serial));
    expect(pillRectFor(slots, "agent", pillToken("room", "agent", second.serial))).toBeNull();
  });
});
