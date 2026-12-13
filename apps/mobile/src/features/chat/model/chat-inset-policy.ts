type InsetMotionFrame = {
  moving: boolean;
  insetMoving: boolean;
  inset: number;
  target: number;
  userOwns: boolean;
};

// The native padding correction would write over an app move that already includes the new inset.
export function insetOwned(owned: boolean, { moving, insetMoving, inset, target, userOwns }: InsetMotionFrame) {
  "worklet";
  if (!insetMoving || userOwns) return false;
  if (moving) return true;
  // The move is over and the room still changes. The rest of a shrinking room would take the list off
  // the end the move reached, so the list stays ours until the room rests. A growing room is the
  // other way round: our writes stop at the range the room has reached, and the scroll view follows
  // the rest from there.
  return owned && target < inset;
}
