// How many frames an arrival waits for its rows to be in the list and measured.
export const ARRIVAL_MEASURE_FRAMES = 30;

// One request to place the list for rows that arrived. room and epoch tell whether the person has
// changed conversation or moved the list since it was made.
export type ArrivalPass = {
  room: number;
  first: string;
  readFrom: readonly string[];
  epoch: number;
  frames: number;
  retried: boolean;
};

// Where reading may start when an arrival takes over one that was still held: the held rows came
// first, so they stay first.
export function arrivalCandidates(held: readonly string[], next: readonly string[]) {
  return [...held, ...next.filter((id) => !held.includes(id))];
}

// A second look that still can't measure the rows, and has no first line to stop at, leaves the
// list where it is: the end it would move to is made of estimated heights.
export function arrivalStays(pass: ArrivalPass, target: number | null, measured: boolean) {
  return pass.retried && target === null && !measured;
}

// An arrival whose first row the list doesn't have is a different case from rows that are there
// without a size. It waits a number of frames, then is held for one more look when the list's rows
// or layout change, and after that look it ends.
export function createArrivalRetry<T extends ArrivalPass>(limit = ARRIVAL_MEASURE_FRAMES) {
  let held: T | null = null;
  return {
    waiting: () => held !== null,
    // A frame in which the list doesn't have the first row. Only "wait" asks for another frame.
    miss(pass: T): "wait" | "hold" | "lost" {
      pass.frames += 1;
      if (pass.retried) return "lost";
      if (pass.frames < limit) return "wait";
      held = pass;
      return "hold";
    },
    // The held pass, for its one more look. It is given out once, and only when the person hasn't
    // changed room or moved the list since it was made and the list still follows the end.
    take(room: number, epoch: number, following: boolean) {
      const pass = held;
      held = null;
      if (!pass || pass.room !== room || pass.epoch !== epoch || !following) return null;
      pass.retried = true;
      pass.frames = 0;
      return pass;
    },
    drop() {
      held = null;
    },
  };
}
