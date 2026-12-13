// What a touch on the list ends.
export type TouchInterrupt = {
  // A go to the latest messages that still loads is given up.
  navigation: boolean;
  // Moves that wait or run are ended, not held until the finger lifts.
  invalidate: boolean;
  // The list's own scroll is stopped.
  scroll: boolean;
};

// A tap holds the list until the finger lifts. It doesn't give up a go to the latest messages: the
// rows are replaced either way, and the list has to land on them. It also leaves an open that still
// places its row alone, or the chat would open at the end instead. A drag, an open at a row or
// another room takes the list over and ends all of it.
export function touchInterrupt(tap: boolean, interrupted: boolean, placing: boolean): TouchInterrupt {
  if (!tap) return { navigation: true, invalidate: true, scroll: true };
  if (placing) return { navigation: false, invalidate: false, scroll: false };
  return { navigation: false, invalidate: interrupted, scroll: true };
}

// The list is held while a finger is down or an open places its row. The one that ends first leaves
// the hold to the other.
export function listReleases(touching: boolean, placing: boolean) {
  return !touching && !placing;
}

// Only follow-end is drawn from the touch, so a touch on a list that doesn't follow the end draws
// nothing again.
export function touchRedraws(was: boolean, down: boolean, endFollow: boolean) {
  return was !== down && endFollow;
}
