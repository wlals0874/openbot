export function arrivalDelay(index: number, count: number) {
  return count >= 3 && count <= 5 ? index * 45 : 0;
}

export function latestButtonVisible(distance: number, visible: boolean, show: number, hide: number) {
  "worklet";
  return distance > (visible ? hide : show);
}

// Stop at the first new row if the batch cannot fit in the viewport.
export function arrivalDestination(end: number, first: number, header: number) {
  return Math.max(0, Math.min(end, first - header));
}
