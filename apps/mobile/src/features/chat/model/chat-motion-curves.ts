export const CHAT_CURVE = {
  easeOut: [0.23, 1, 0.32, 1],
  easeInOut: [0.45, 0, 0.25, 1],
  // CSS ease: a soft start and a long, gentle stop. Every motion in the duet recording fits it.
  ease: [0.25, 0.1, 0.25, 1],
  // A pop that runs about 5% past its end and settles back, as a message bubble does on iOS.
  pop: [0.34, 1.4, 0.64, 1],
} as const;

// Phases of a reply's morph, as shares of its time. The status words fade out over the first third
// and the reply's words never start before a quarter: at 0.18 with no floor a one-line reply swapped
// its words in about 100ms on the phone and read as a cut.
export const CHAT_MORPH = {
  labelEnd: 0.3,
  wordsStart: 0.24,
  growStart: 0.12,
  growEnd: 0.72,
  riseLag: 0.08,
  textEnd: 0.95,
} as const;

export type ChatCurve = readonly [number, number, number, number];

export function curveAt(curve: ChatCurve, t: number): number {
  "worklet";
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const [x1, y1, x2, y2] = curve;
  const along = (s: number, a: number, b: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let low = 0;
  let high = 1;
  let s = t;
  for (let i = 0; i < 8; i += 1) {
    const x = along(s, x1, x2) - t;
    if (Math.abs(x) < 1e-6) return along(s, y1, y2);
    if (x > 0) high = s;
    else low = s;
    const slope = 3 * x1 * (1 - s) ** 2 + 6 * (x2 - x1) * s * (1 - s) + 3 * (1 - x2) * s * s;
    const next = slope > 1e-6 ? s - x / slope : (low + high) / 2;
    s = next > low && next < high ? next : (low + high) / 2;
  }
  return along(s, y1, y2);
}
