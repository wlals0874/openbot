// A status shows for at least this long before the next one takes its place. When the chat comes
// back from the background, the steps it missed arrive at once: the words then change once, to the
// latest step, instead of flicking through each one.
export const STATUS_HOLD_MS = 700;

// How long a new status waits before it shows, after the one on screen showed at `shownAt`.
export function statusWait(shownAt: number, now: number, hold = STATUS_HOLD_MS): number {
  return Math.max(0, shownAt + hold - now);
}
