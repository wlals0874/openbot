// The waiting row's small surface grows into its reply's bubble on one progress, 0 to 1. The status
// words fade first, then the surface grows from the pill's place to the bubble's, the reply's words
// show once the surface has room for a first line, and the last stretch only hands over to the real
// bubble, which the surface then is.
export const MORPH_LABEL_END = 0.2;
export const MORPH_GROW_START = 0.2;
export const MORPH_GROW_END = 0.7;
export const MORPH_TEXT_END = 0.95;
// A pill farther than this from its reply's corner is not the one that reply took over from: the
// measure came late or from another place, and the reply enters the usual way instead.
const MORPH_REACH_X = 120;
const MORPH_REACH_Y = 40;

export type MorphRect = { x: number; y: number; width: number; height: number };
// How far each edge of the surface starts inside the bubble. Negative: the pill reaches past it.
export type MorphInsets = { left: number; top: number; right: number; bottom: number };

function clamp01(value: number): number {
  "worklet";
  return Math.min(1, Math.max(0, value));
}

export function morphLabelOpacity(progress: number): number {
  "worklet";
  return 1 - clamp01(progress / MORPH_LABEL_END);
}

// Ease out, so the surface starts off at once and settles into the bubble.
export function morphGrowth(progress: number): number {
  "worklet";
  const t = clamp01((progress - MORPH_GROW_START) / (MORPH_GROW_END - MORPH_GROW_START));
  return 1 - (1 - t) ** 3;
}

// The reply's words wait for the surface to cover their first line, then fade in over what is left
// before the handover.
export function morphTextOpacity(progress: number, insets: MorphInsets, firstLine: number): number {
  "worklet";
  const lead = Math.max(0, insets.top, insets.left);
  const room = lead <= 0 ? 0 : clamp01(1 - firstLine / (2 * lead));
  const from = MORPH_GROW_START + (MORPH_GROW_END - MORPH_GROW_START) * (1 - (1 - room) ** (1 / 3));
  return clamp01((progress - from) / (MORPH_TEXT_END - from));
}

// Both rects in the same frame of reference: the page across, the list's content down.
export function morphInsets(pill: MorphRect, bubble: MorphRect): MorphInsets | null {
  "worklet";
  if (pill.width <= 0 || pill.height <= 0 || bubble.width <= 0 || bubble.height <= 0) return null;
  const left = pill.x - bubble.x;
  const top = pill.y - bubble.y;
  if (Math.abs(left) > MORPH_REACH_X || Math.abs(top) > MORPH_REACH_Y) return null;
  if (Math.abs(left + pill.width - bubble.width) > Math.max(MORPH_REACH_X, bubble.width)) return null;
  return { left, top, right: bubble.width - left - pill.width, bottom: bubble.height - top - pill.height };
}

export function morphFrame(insets: MorphInsets, growth: number): MorphInsets {
  "worklet";
  const rest = 1 - clamp01(growth);
  return { left: insets.left * rest, top: insets.top * rest, right: insets.right * rest, bottom: insets.bottom * rest };
}

// Never rounder than half the surface's height, so a low pill keeps its shape.
export function morphRadius(pillRadius: number, bubbleRadius: number, growth: number, height: number): number {
  "worklet";
  const g = clamp01(growth);
  return Math.max(0, Math.min(pillRadius + (bubbleRadius - pillRadius) * g, height / 2));
}

// A status surface never narrows while its task runs: a shorter label keeps the widest width so far.
export function pillMinWidth(kept: number, measured: number): number {
  return measured > kept + 0.5 ? measured : kept;
}
