// The moment in the video a coach marked: a time, and optionally the joints
// (0-1 across and down the picture) and which angles were showing. No picture
// is kept - the athlete's own video is shown at that time with these on it.
const MARKED_JOINTS = ["shoulder", "elbow", "wrist", "hip", "knee", "ankle"] as const;
const MARKED_ANGLES = ["knee", "hip", "elbow"] as const;
const MAX_MARKED_TIME_SECONDS = 3600;

type JsonRecord = Record<string, unknown>;
export type MarkedFrame = Readonly<{ time_seconds: number; points: Record<string, { x: number; y: number }>; angles: string[] }>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  return Object.freeze({ time_seconds: Math.round(time * 1e3) / 1e3, points, angles: MARKED_ANGLES.filter((angle) => angles.includes(angle)) });
}
