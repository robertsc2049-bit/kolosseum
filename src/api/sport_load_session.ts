// DEV NOTE: The gym session fits around the sport (pure). What a
// self-directed athlete logged outside the gym - practice, matches,
// conditioning, with minutes, effort and jumps - changes today's session the
// way their S&C coach would:
// - after a match yesterday, a big sport day (twice their usual daily sport
//   load and at least 400 load points in the last 24 h), 200+ jumps in the
//   last 48 h, or a fast bowler's 120+ balls (20 overs) in the last 48 h:
//   no reactive jumps today (landing drills stay), and the heavy
//   lower-body lifts are a set shorter and a notch lighter (5 points of %, or
//   1 RPE);
// - otherwise, in a heavy sport week - the last 7 days at least 1.5x their
//   usual week (the same spike line as Coach Analysis) and at least 600 load
//   points, with at least two weeks of logged sport to compare against - the
//   heavy lower-body lifts and the reactive jumps are a set shorter for the
//   week, at the same weight: the sport is already loading the legs, so the
//   gym keeps strength with less volume (landing drills stay as written);
// - otherwise, nothing changes.
// Upper-body work is left as it is. The change is stamped on the session so
// the coach can see why.

type Json = Record<string, unknown>;

export type SportEntry = Readonly<{ date: string; kind: string; minutes: number; srpe: number; jumps?: number | null; balls_bowled?: number | null }>;

export const BIG_DAY_MIN_LOAD = 400;
export const BIG_DAY_FACTOR = 2;
export const JUMPS_48H_LIMIT = 200;
// A long day's bowling: 20 overs. Front-foot landings and trunk rotation load
// the same legs and back the heavy lifts do.
export const BALLS_48H_LIMIT = 120;
export const HEAVY_WEEK_FACTOR = 1.5;
export const HEAVY_WEEK_MIN_LOAD = 600;

const LOWER_HEAVY = new Set(["squat", "hinge", "single_leg_squat", "single_leg_hinge", "lunge"]);
const LANDING_DRILL = /_to_stick$/u;
const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

export function sportLoadToday(entries: readonly SportEntry[], today: string): Json {
  const yesterday = addDays(today, -1);
  const load = (entry: SportEntry) => Math.max(0, entry.minutes) * Math.max(0, entry.srpe);
  const matchYesterday = entries.some((entry) => entry.kind === "match" && (entry.date === yesterday || entry.date === today));
  const last24h = entries.filter((entry) => entry.date === yesterday || entry.date === today).reduce((sum, entry) => sum + load(entry), 0);
  // Their usual: mean daily sport load over the 28 days before yesterday.
  const window = entries.filter((entry) => entry.date >= addDays(today, -29) && entry.date < yesterday);
  const usualDaily = window.reduce((sum, entry) => sum + load(entry), 0) / 28;
  const jumps48h = entries.filter((entry) => entry.date >= addDays(today, -2)).reduce((sum, entry) => sum + (Number(entry.jumps) || 0), 0);
  const balls48h = entries.filter((entry) => entry.date >= addDays(today, -2)).reduce((sum, entry) => sum + (Number(entry.balls_bowled) || 0), 0);
  const bigDay = last24h >= BIG_DAY_MIN_LOAD && last24h >= BIG_DAY_FACTOR * Math.max(usualDaily, 1);
  // This week against their usual week: the last 7 days, and the 24 days
  // before them (what the session's 31 days of entries hold) as a weekly rate.
  // Only once there is sport logged in two of those weeks, so a first week
  // of logging is never a spike.
  const weekStart = addDays(today, -6);
  const lastWeek = entries.filter((entry) => entry.date >= weekStart && entry.date <= today).reduce((sum, entry) => sum + load(entry), 0);
  const before = entries.filter((entry) => entry.date >= addDays(today, -30) && entry.date < weekStart);
  const usualWeekly = (before.reduce((sum, entry) => sum + load(entry), 0) * 7) / 24;
  const weeksLogged = new Set(before.filter((entry) => load(entry) > 0).map((entry) => Math.floor((Date.parse(`${weekStart}T00:00:00Z`) - Date.parse(`${entry.date}T00:00:00Z`) - 1) / (7 * 86_400_000)))).size;
  const heavyWeek = weeksLogged >= 2 && lastWeek >= HEAVY_WEEK_MIN_LOAD && lastWeek >= HEAVY_WEEK_FACTOR * usualWeekly;
  const reason = matchYesterday ? "match" : bigDay ? "big_sport_day" : jumps48h >= JUMPS_48H_LIMIT ? "jump_load" : balls48h >= BALLS_48H_LIMIT ? "bowling_load" : heavyWeek ? "heavy_week" : null;
  return { reason, last_24h_load: Math.round(last24h), usual_daily_load: Math.round(usualDaily), jumps_48h: jumps48h, balls_48h: balls48h, last_7d_load: Math.round(lastWeek), usual_weekly_load: Math.round(usualWeekly) };
}

export function applySportLoad(exercises: readonly Json[], today: Json, patternOf: (exerciseId: string) => string | undefined): { exercises: Json[]; adjustment: Json | null } {
  if (!today.reason) return { exercises: [...exercises], adjustment: null };
  if (today.reason === "heavy_week") return applyHeavyWeek(exercises, today, patternOf);
  const removed: string[] = [];
  const lightened: string[] = [];
  const out: Json[] = [];
  for (const exercise of exercises) {
    const id = String(exercise.exercise_id ?? "").replace(/__r[0-9]+$/u, "");
    const pattern = patternOf(id) ?? "";
    const working = !exercise.segment || exercise.segment === "working";
    if (working && /^jump_/u.test(pattern) && !LANDING_DRILL.test(id)) { removed.push(id); continue; }
    if (working && LOWER_HEAVY.has(pattern) && Number(exercise.sets) > 0) {
      const intensity = (exercise.intensity ?? {}) as Json;
      const lighter = intensity.type === "percent_1rm" && Number.isFinite(Number(intensity.value)) ? { ...intensity, value: Math.max(50, Number(intensity.value) - 5) }
        : intensity.type === "rpe" && Number.isFinite(Number(intensity.value)) ? { ...intensity, value: Math.max(5, Number(intensity.value) - 1) }
        : intensity.type === "load" && Number.isFinite(Number(intensity.value)) ? { ...intensity, value: Math.max(2.5, Math.floor((Number(intensity.value) * 0.95) / 2.5) * 2.5) }
        : intensity;
      out.push({ ...exercise, sets: Math.max(1, Number(exercise.sets) - 1), intensity: lighter });
      lightened.push(id);
      continue;
    }
    out.push(exercise);
  }
  if (!removed.length && !lightened.length) return { exercises: [...exercises], adjustment: null };
  return { exercises: out, adjustment: { ...today, removed, lightened } };
}

// A heavy sport week: a set off the heavy leg work and the reactive jumps,
// weights and effort as written.
function applyHeavyWeek(exercises: readonly Json[], today: Json, patternOf: (exerciseId: string) => string | undefined): { exercises: Json[]; adjustment: Json | null } {
  const lightened: string[] = [];
  const out = exercises.map((exercise) => {
    const id = String(exercise.exercise_id ?? "").replace(/__r[0-9]+$/u, "");
    const pattern = patternOf(id) ?? "";
    const working = !exercise.segment || exercise.segment === "working";
    const legsOrJumps = LOWER_HEAVY.has(pattern) || (/^jump_/u.test(pattern) && !LANDING_DRILL.test(id));
    if (!working || !legsOrJumps || !(Number(exercise.sets) > 1)) return exercise;
    lightened.push(id);
    return { ...exercise, sets: Number(exercise.sets) - 1 };
  });
  if (!lightened.length) return { exercises: [...exercises], adjustment: null };
  return { exercises: out, adjustment: { ...today, removed: [], lightened } };
}

export function sportLoadNote(adjustment: Json): string {
  if (adjustment.reason === "heavy_week") {
    return `Lighter this week: ${adjustment.last_7d_load} sport load points in the last 7 days, against about ${adjustment.usual_weekly_load} a week usually - your leg work and jumps a set shorter, at the same weight.`;
  }
  const why = adjustment.reason === "match" ? "after your match"
    : adjustment.reason === "big_sport_day" ? `after a big day of training (${adjustment.last_24h_load} load points, against ${adjustment.usual_daily_load} usually)`
    : adjustment.reason === "bowling_load" ? `after ${adjustment.balls_48h} balls bowled in the last two days`
    : `after ${adjustment.jumps_48h} jumps in the last two days`;
  const parts = [
    (adjustment.removed as string[]).length ? "no jumps today" : "",
    (adjustment.lightened as string[]).length ? "your heavy leg work a set shorter and a little lighter" : ""
  ].filter(Boolean);
  return `Lighter today ${why}: ${parts.join(", and ")}.`;
}
