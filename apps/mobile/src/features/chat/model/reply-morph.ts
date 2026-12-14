// The waiting row's small surface grows into its reply's bubble on one progress, 0 to 1. The status
// words fade first, then the surface grows from the pill's place to the bubble's, the reply's words
// show once the surface has room for a first line, and the last stretch only hands over to the real
// bubble, which the surface then is.
import { CHAT_CURVE, CHAT_MORPH, curveAt } from "./chat-motion-curves";

export const MORPH_LABEL_END = CHAT_MORPH.labelEnd;
export const MORPH_GROW_START: number = CHAT_MORPH.growStart;
export const MORPH_GROW_END: number = CHAT_MORPH.growEnd;
export const MORPH_RISE_LAG = CHAT_MORPH.riseLag;
export const MORPH_TEXT_END = CHAT_MORPH.textEnd;
// A pill farther than this from its reply's corner is not the one that reply took over from: the
// measure came late or from another place, and the reply enters the usual way instead.
const MORPH_REACH_X = 120;
const MORPH_REACH_Y = 40;

export type MorphRect = { x: number; y: number; width: number; height: number };
// How far each edge of the surface starts inside the bubble. Negative: the pill reaches past it.
export type MorphInsets = { left: number; top: number; right: number; bottom: number };
export type MorphSize = { width: number; height: number };
// Where the pill sits in its reply's bubble, and the bubble's size when that was measured.
export type MorphStart = MorphInsets & MorphSize;
// The surface at one progress: its insets from the bubble's edges and its corner.
export type MorphShape = MorphInsets & { radius: number };
export type MorphShift = { x: number; y: number };
export type MorphTrail = { right: number; bottom: number };

const NO_TRAIL: MorphTrail = { right: 0, bottom: 0 };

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
  return curveAt(CHAT_CURVE.easeOut, clamp01((progress - MORPH_GROW_START) / (MORPH_GROW_END - MORPH_GROW_START)));
}

export function morphRise(progress: number): number {
  "worklet";
  return morphGrowth(progress - MORPH_RISE_LAG);
}

function morphReach(progress: number): number {
  "worklet";
  return Math.min(morphGrowth(progress), morphRise(progress));
}

function progressFor(reach: number): number {
  "worklet";
  if (reach <= 0) return MORPH_GROW_START;
  let low = MORPH_GROW_START;
  let high = MORPH_GROW_END + MORPH_RISE_LAG;
  for (let i = 0; i < 24; i += 1) {
    const mid = (low + high) / 2;
    if (morphReach(mid) >= reach) high = mid;
    else low = mid;
  }
  return high;
}

// The reply's words wait for the surface to cover their first line, then fade in over what is left
// before the handover. With the bubble's height, the surface's lower edge has to clear that line too.
export function morphTextOpacity(progress: number, insets: MorphInsets, firstLine: number, height = 0): number {
  "worklet";
  const lead = Math.max(0, insets.top, insets.left);
  const under = height > 0 && insets.bottom > 0 ? clamp01(1 - (height - firstLine) / insets.bottom) : 0;
  const room = Math.max(lead <= 0 ? 0 : clamp01(1 - firstLine / (2 * lead)), under);
  const from = Math.min(progressFor(room), MORPH_TEXT_END - 0.05);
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

export function morphFrame(insets: MorphInsets, growth: number, rise = growth): MorphInsets {
  "worklet";
  const across = 1 - clamp01(growth);
  const down = 1 - clamp01(rise);
  return {
    left: insets.left * across,
    top: insets.top * down,
    right: insets.right * across,
    bottom: insets.bottom * down,
  };
}

// Never rounder than half the surface's height, so a low pill keeps its shape.
export function morphRadius(pillRadius: number, bubbleRadius: number, growth: number, height: number): number {
  "worklet";
  const g = clamp01(growth);
  return Math.max(0, Math.min(pillRadius + (bubbleRadius - pillRadius) * g, height / 2));
}

// Without a pill that can be placed against the bubble there is nothing to grow from.
export function morphFrom(pill: MorphRect | null, bubble: MorphRect | null): MorphStart | null {
  "worklet";
  const insets = pill && bubble ? morphInsets(pill, bubble) : null;
  return insets && bubble ? { ...insets, width: bubble.width, height: bubble.height } : null;
}

// A reply that can't grow out of its pill only fades in, on the short clock.
export function morphDuration(start: MorphStart | null, morphMs: number, fadeMs: number): number {
  "worklet";
  return start ? morphMs : fadeMs;
}

// A reply can get more words while its surface grows. The pill keeps its place and its size, so the
// room the bubble gained lies past its far edges.
export function morphInsetsNow(start: MorphStart, now: MorphSize): MorphInsets {
  "worklet";
  return {
    left: start.left,
    top: start.top,
    right: start.right + now.width - start.width,
    bottom: start.bottom + now.height - start.height,
  };
}

// Where the surface is at one progress and how round. The backdrop is drawn from this and the reply's
// words are clipped by it, so the two can't come apart.
export function morphShape(
  start: MorphStart,
  now: MorphSize,
  progress: number,
  pillRadius: number,
  bubbleRadius: number,
): MorphShape {
  "worklet";
  const growth = morphGrowth(progress);
  const frame = morphFrame(morphInsetsNow(start, now), growth, morphRise(progress));
  return { ...frame, radius: morphRadius(pillRadius, bubbleRadius, growth, now.height - frame.top - frame.bottom) };
}

function inBubble(inset: number, scale: number): number {
  "worklet";
  const inside = Math.max(0, inset);
  return scale > 0 ? Math.round(inside * scale) / scale : inside;
}

// The part of the surface that lies in the bubble. The words never leave the bubble, so the edge of a
// pill that reaches past it clips nothing. With the screen's scale the edges land on whole pixels, as
// the layout puts the backdrop's.
export function morphClip(shape: MorphShape, scale = 0): MorphShape {
  "worklet";
  return {
    left: inBubble(shape.left, scale),
    top: inBubble(shape.top, scale),
    right: inBubble(shape.right, scale),
    bottom: inBubble(shape.bottom, scale),
    radius: shape.radius,
  };
}

// What the reply's words are clipped to at one progress. The words keep their final width and lines
// and show only where the surface is. From the handover on, and for a reply that only fades in,
// nothing is held back: the surface is the bubble by then, which clips its own words.
export function morphWordsClip(
  start: MorphStart | null,
  now: MorphSize,
  progress: number,
  pillRadius: number,
  bubbleRadius: number,
  scale = 0,
  trail: MorphTrail = NO_TRAIL,
): MorphShape {
  "worklet";
  if (!start || progress >= MORPH_TEXT_END) {
    if (trail.right <= 0 && trail.bottom <= 0) return { left: 0, top: 0, right: 0, bottom: 0, radius: 0 };
    return morphClip({ left: 0, top: 0, right: trail.right, bottom: trail.bottom, radius: bubbleRadius }, scale);
  }
  const shape = morphShape(start, now, progress, pillRadius, bubbleRadius);
  return morphClip({ ...shape, right: shape.right + trail.right, bottom: shape.bottom + trail.bottom }, scale);
}

export function morphTrail(box: MorphSize | null, shown: MorphSize | null): MorphTrail {
  "worklet";
  if (!box || !shown) return NO_TRAIL;
  return { right: Math.max(0, box.width - shown.width), bottom: Math.max(0, box.height - shown.height) };
}

export function morphWordsOpacity(
  start: MorphStart | null,
  now: MorphSize,
  progress: number,
  firstLine: number,
): number {
  "worklet";
  if (!start) return clamp01(progress);
  return morphTextOpacity(progress, morphInsetsNow(start, now), firstLine, now.height);
}

// The clip is drawn by four layers of the bubble's own size, one inside the other, each moved so that
// one of its corners is a corner of the clip: top left, top right, bottom right, bottom left. Every
// shift is from the layer before, and the last one puts the words back where the bubble laid them
// out. Layers only move: nothing is laid out again, so no line of the words wraps differently.
export function morphClipShifts(clip: MorphInsets): MorphShift[] {
  "worklet";
  const places = [
    { x: clip.left, y: clip.top },
    { x: 0 - clip.right, y: clip.top },
    { x: 0 - clip.right, y: 0 - clip.bottom },
    { x: clip.left, y: 0 - clip.bottom },
    { x: 0, y: 0 },
  ];
  const shifts: MorphShift[] = [];
  let x = 0;
  let y = 0;
  for (const place of places) {
    shifts.push({ x: place.x - x, y: place.y - y });
    x = place.x;
    y = place.y;
  }
  return shifts;
}

// The duet's reply comes in two beats: its grey pill widens into the bubble while the dots fade, then
// the words show in the full bubble. Nothing is clipped: the words wait until there is room for all.
export const DUET_GROW_END = 0.65;

export function duetGrowth(progress: number): number {
  "worklet";
  return curveAt(CHAT_CURVE.easeOut, clamp01(progress / DUET_GROW_END));
}

export function duetLabelOpacity(progress: number): number {
  "worklet";
  return 1 - clamp01(progress / DUET_GROW_END);
}

export function duetWordsOpacity(progress: number): number {
  "worklet";
  return clamp01((progress - DUET_GROW_END) / (1 - DUET_GROW_END));
}

export function duetShape(
  start: MorphStart,
  now: MorphSize,
  progress: number,
  pillRadius: number,
  bubbleRadius: number,
): MorphShape {
  "worklet";
  const growth = duetGrowth(progress);
  const frame = morphFrame(morphInsetsNow(start, now), growth, growth);
  return { ...frame, radius: morphRadius(pillRadius, bubbleRadius, growth, now.height - frame.top - frame.bottom) };
}

// A status surface never narrows while its task runs: a shorter label keeps the widest width so far.
export function pillMinWidth(kept: number, measured: number): number {
  return measured > kept + 0.5 ? measured : kept;
}
