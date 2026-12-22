// The moment in the video a coach marked: a time, and optionally the joints
// (0-1 across and down the picture), which angles were showing, and the path of
// the bar through one rep (where it was at each time). No picture
// is kept - the athlete's own video is shown at that time with these on it.
const MARKED_JOINTS = ["shoulder", "elbow", "wrist", "hip", "knee", "ankle"] as const;
const MARKED_ANGLES = ["knee", "hip", "elbow"] as const;
const MAX_MARKED_TIME_SECONDS = 3600;
const MAX_BAR_POINTS = 300;

type JsonRecord = Record<string, unknown>;
export type MarkedFrame = Readonly<{ time_seconds: number; points: Record<string, { x: number; y: number }>; angles: string[]; bar?: { t: number; x: number; y: number }[] }>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const within = (value: unknown, most: number): value is number => typeof value === "number" && value >= 0 && value <= most;
const rounded = (value: number, by: number) => Math.round(value * by) / by;

function parseBar(value: unknown): { t: number; x: number; y: number }[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_BAR_POINTS) return null;
  const bar: { t: number; x: number; y: number }[] = [];
  for (const point of value) {
    if (!isRecord(point)) return null;
    const { t, x, y } = point;
    if (!within(t, MAX_MARKED_TIME_SECONDS) || !within(x, 1) || !within(y, 1)) return null;
    if (bar.length && t < bar[bar.length - 1]!.t) return null;
    bar.push({ t: rounded(t, 1e3), x: rounded(x, 1e4), y: rounded(y, 1e4) });
  }
  return bar;
}

// null when nothing was marked, undefined when what was sent isn't a mark.
export function parseMarkedFrame(value: unknown): MarkedFrame | null | undefined {
  if (value === undefined || value === null) return null;
  if (!isRecord(value)) return undefined;
  const time = value.time_seconds;
  if (typeof time !== "number" || !(time >= 0 && time <= MAX_MARKED_TIME_SECONDS)) return undefined;
  const given = value.points ?? {};
  if (!isRecord(given)) return undefined;
  const points: Record<string, { x: number; y: number }> = {};
  for (const [joint, point] of Object.entries(given)) {
    if (!(MARKED_JOINTS as readonly string[]).includes(joint) || !isRecord(point)) return undefined;
    const { x, y } = point;
    if (typeof x !== "number" || typeof y !== "number" || !(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return undefined;
    points[joint] = { x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 };
  }
  const angles = value.angles ?? [];
  if (!Array.isArray(angles) || angles.some((angle) => !(MARKED_ANGLES as readonly unknown[]).includes(angle))) return undefined;
  const bar = value.bar === undefined ? undefined : parseBar(value.bar);
  if (bar === null) return undefined;
  return Object.freeze({ time_seconds: Math.round(time * 1e3) / 1e3, points, angles: MARKED_ANGLES.filter((angle) => angles.includes(angle)), ...(bar ? { bar } : {}) });
}
