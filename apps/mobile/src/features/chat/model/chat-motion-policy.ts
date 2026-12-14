export type MotionRequest =
  | { owner: "resize" | "growth" | "arrival" | "send" | "latest"; push: boolean }
  | { owner: "anchor"; push: true; offset: number };

const priority = { resize: 0, growth: 1, arrival: 2, send: 3, anchor: 4, latest: 5 };

export function mergeMotion(current: MotionRequest | null, next: MotionRequest): MotionRequest {
  "worklet";
  if (!current) return next;
  const winner = priority[current.owner] > priority[next.owner] ? current : next;
  return winner.push || (!current.push && !next.push) ? winner : { ...winner, push: true };
}

export function motionTarget(request: MotionRequest, end: number, scroll: number) {
  const target = request.owner === "anchor" ? request.offset : end;
  if (!Number.isFinite(target) || !Number.isFinite(scroll)) return null;
  return Math.max(0, target, request.owner === "anchor" || request.owner === "arrival" ? scroll : 0);
}

export function motionDriver(
  touch: boolean,
  keyboard: boolean,
  followsEnd: boolean,
  owner: MotionRequest["owner"],
  moving: boolean,
) {
  "worklet";
  if (touch) return "touch";
  if (keyboard) return "keyboard";
  if (followsEnd && !moving && (owner === "resize" || owner === "growth" || owner === "arrival")) return "place";
  return "spring";
}

export function liftFreeze(state: {
  moving: boolean;
  pushing: boolean;
  sendHold: boolean;
  keyboardRide: boolean;
  insetHold: boolean;
}) {
  "worklet";
  return (state.moving && state.pushing) || state.sendHold || state.keyboardRide || state.insetHold;
}

export function libraryFollowsEnd(followsEnd: boolean, settling: boolean) {
  return followsEnd && settling;
}

// The list's frame changing size, not its rows: the library keeps the end in place unless one of our
// springs or a send is moving the list, which would then have two writers.
export function libraryFollowsFrame(followsEnd: boolean, oursMoving: boolean) {
  return followsEnd && !oursMoving;
}

export function keyboardRideOffset(
  from: { offset: number; obstruction: number; target: number },
  obstruction: number,
  end: number,
  following: boolean,
) {
  "worklet";
  const distance = from.target - from.obstruction;
  if (
    !Number.isFinite(from.offset) ||
    !Number.isFinite(distance) ||
    Math.abs(distance) < 1 ||
    !Number.isFinite(end) ||
    !Number.isFinite(obstruction)
  )
    return null;
  const share = Math.min(1, Math.max(0, (obstruction - from.obstruction) / distance));
  return following
    ? from.offset + (end - from.offset) * share
    : Math.min(end, Math.max(0, from.offset + obstruction - from.obstruction));
}

export function createMotionQueue(schedule: (run: () => void) => number, cancel: (id: number) => void) {
  let frame: number | null = null;
  let pending: MotionRequest | null = null;
  let generation = 0;
  let paused = false;
  return {
    generation: () => generation,
    pause(active: MotionRequest | null) {
      paused = true;
      if (active) pending = pending ? mergeMotion(active, pending) : active;
    },
    resume() {
      if (!paused) return null;
      paused = false;
      const request = pending;
      pending = null;
      return request;
    },
    invalidate() {
      paused = false;
      generation += 1;
      if (frame !== null) cancel(frame);
      frame = null;
      pending = null;
    },
    request(next: MotionRequest, apply: (request: MotionRequest, epoch: number) => void) {
      pending = mergeMotion(pending, next);
      if (paused || frame !== null) return;
      const epoch = generation;
      frame = schedule(() => {
        if (epoch !== generation) return;
        frame = null;
        if (paused) return;
        const request = pending;
        pending = null;
        if (request) apply(request, epoch);
      });
    },
  };
}

// A chat spring rests once it is this share of its distance away and slow, and never further than
// SPRING_REST_MAX: resting snaps to the target, and a share of a long move is a step the eye catches.
const SPRING_REST_SHARE = 1e-3;
const SPRING_REST_MAX = 1;

export function springRest(span: number) {
  "worklet";
  return Math.min(span * SPRING_REST_SHARE, SPRING_REST_MAX);
}

// How far a critically damped move of this rate has come after `seconds`. A send ghost can close its
// width on a faster one than its place, as the duet's does (width about 230ms, place about 370ms),
// and never falls behind the place's own progress.
export function fasterProgress(omega: number | null, seconds: number, progress: number) {
  "worklet";
  if (omega === null || seconds <= 0) return progress;
  const t = omega * seconds;
  return Math.max(progress, 1 - (1 + t) * Math.exp(-t));
}
