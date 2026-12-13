// The header's fading edge, below the safe area. Rows placed under the header, such as the New line
// and a remembered place, and the send ghost's list frame all measure from this one height.
export const CHAT_HEADER_EDGE = 82;
const HEADER_CLEARANCE = 2;

export function chatHeaderHeight(topInset: number): number {
  return topInset + CHAT_HEADER_EDGE + HEADER_CLEARANCE;
}

export function chatContentIsVisible(
  content: number,
  viewport: number,
  scrollY: number,
  obstruction: number,
  slack = 2,
): boolean {
  "worklet";
  return content <= scrollY + viewport - obstruction + slack;
}
