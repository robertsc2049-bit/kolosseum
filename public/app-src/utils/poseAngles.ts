import type { BarPoint } from "./barPath";

// The line figure drawn over a form video: which joints, which lines, and the
// angle at a joint. Points are 0-1 across and down the picture.
export type Joint = "shoulder" | "elbow" | "wrist" | "hip" | "knee" | "ankle";
export type AngleName = "knee" | "hip" | "elbow";
export type Point = { x: number; y: number };
export type Points = Partial<Record<Joint, Point>>;
export type MarkedFrame = { time_seconds: number; points: Points; angles: AngleName[]; bar?: BarPoint[] };
type Landmark = { x: number; y: number; visibility?: number };

export const JOINTS: Joint[] = ["shoulder", "elbow", "wrist", "hip", "knee", "ankle"];
export const LINES: [Joint, Joint][] = [["shoulder", "elbow"], ["elbow", "wrist"], ["shoulder", "hip"], ["hip", "knee"], ["knee", "ankle"]];
export const ANGLES: Record<AngleName, [Joint, Joint, Joint]> = {
  knee: ["hip", "knee", "ankle"],
  hip: ["shoulder", "hip", "knee"],
  elbow: ["shoulder", "elbow", "wrist"]
};
export const ANGLE_NAMES: AngleName[] = ["knee", "hip", "elbow"];

// MediaPipe pose landmark numbers: [left, right].
const LANDMARK: Record<Joint, [number, number]> = { shoulder: [11, 12], elbow: [13, 14], wrist: [15, 16], hip: [23, 24], knee: [25, 26], ankle: [27, 28] };
// Below this the joint is left out, never guessed.
const SURE = 0.5;

// In degrees, 0-180. `aspect` is the picture's width over its height: without
// it, a tall phone video would squash every angle.
export function angleOf(points: Points, name: AngleName, aspect: number): number | null {
  const [a, b, c] = ANGLES[name].map((joint) => points[joint]);
  if (!a || !b || !c) return null;
  const to = (p: Point) => Math.atan2(p.y - b.y, (p.x - b.x) * aspect);
  const degrees = Math.abs(to(a) - to(c)) * 180 / Math.PI;
  return degrees > 180 ? 360 - degrees : degrees;
}

// The side of the body facing the camera, carried from frame to frame so the
// figure doesn't flick between sides.
export type SideVotes = [number, number];
export function pointsFrom(landmarks: Landmark[] | undefined, votes: SideVotes): Points {
  if (!landmarks) return {};
  for (const side of [0, 1] as const) {
    votes[side] = votes[side] * 0.9 + JOINTS.reduce((sum, joint) => sum + (landmarks[LANDMARK[joint][side]]?.visibility ?? 0), 0);
  }
  const side = votes[0] >= votes[1] ? 0 : 1;
  const points: Points = {};
  for (const joint of JOINTS) {
    const seen = landmarks[LANDMARK[joint][side]];
    if (seen && (seen.visibility ?? 0) >= SURE && seen.x >= 0 && seen.x <= 1 && seen.y >= 0 && seen.y <= 1) points[joint] = { x: seen.x, y: seen.y };
  }
  return points;
}

// While playing, small movements are evened out; a jump is taken as it is.
export function smoothed(before: Points, now: Points): Points {
  const result: Points = {};
  for (const joint of JOINTS) {
    const p = now[joint];
    const o = before[joint];
    if (!p) continue;
    result[joint] = o && Math.hypot(o.x - p.x, o.y - p.y) < 0.05 ? { x: o.x + (p.x - o.x) * 0.7, y: o.y + (p.y - o.y) * 0.7 } : p;
  }
  return result;
}

// Joints an angle being shown still needs.
export function missingJoints(points: Points, shown: AngleName[]): Joint[] {
  return JOINTS.filter((joint) => !points[joint] && shown.some((name) => ANGLES[name].includes(joint)));
}

export function markedFrameFrom(value: unknown): MarkedFrame | null {
  if (!value || typeof value !== "object") return null;
  const frame = value as Partial<MarkedFrame>;
  if (typeof frame.time_seconds !== "number") return null;
  return { time_seconds: frame.time_seconds, points: frame.points ?? {}, angles: Array.isArray(frame.angles) ? frame.angles : [], ...(Array.isArray(frame.bar) && frame.bar.length > 1 ? { bar: frame.bar } : {}) };
}

export function clock(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, "0")}.${tenths % 10}`;
}
