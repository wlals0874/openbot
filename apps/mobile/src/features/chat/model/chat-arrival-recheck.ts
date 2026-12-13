// An arrival that stopped at its first line because rows had no size yet. Keep its reading
// candidates and tail so the recheck belongs to the same batch even as the list changes.
export type ArrivalRecheck = { epoch: number; first: string; last: string; readFrom: readonly string[] };

// What a change of the content's height does with it. sizes are those of the rows from the first
// one that arrived to the end, or null when the list no longer has that row. The content also
// changes for the composer, the keyboard or a row far above, so the arrival waits until its own rows
// are measured, and is read once then. It is dropped when the person has moved the list, the list
// follows the end again, or new rows have replaced the tail.
export function arrivalRecheckStep(
  recheck: ArrivalRecheck,
  epoch: number,
  following: boolean,
  sameTail: boolean,
  sizes: readonly (number | undefined)[] | null,
): "drop" | "wait" | { readFrom: readonly string[] } {
  if (recheck.epoch !== epoch || following || !sameTail || sizes === null) return "drop";
  return sizes.every((size) => size !== undefined) ? { readFrom: recheck.readFrom } : "wait";
}
