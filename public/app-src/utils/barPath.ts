// Following the end of a barbell through a form video, from one tap. The bar is
// found again in each picture by matching a small round patch of it, on this
// device: nothing is downloaded or sent. Positions outside this file are 0-1
// across and down the picture.
export type BarPoint = { t: number; x: number; y: number };
export type Rep = { from: number; to: number }; // places in the path, both included
// Brightness, for the whole picture or (left and top) a part of it.
export type Picture = { data: Float32Array; width: number; height: number; left?: number; top?: number };

const SHORT_SIDE = 720;
// The patch is about as wide as the bar end, so the wall behind it, which moves
// past as the bar does, doesn't count towards the match.
const USUAL_RADIUS = 18;
const RADIUS_RANGE = [9, 22] as const;
// How alike two patches must be, out of 1.
const SEEN_BEFORE = 0.82;
const SAME_AS_LAST = 0.88;
const FOUND_AGAIN = 0.85;
const MAX_VIEWS = 12;
const GIVE_UP_AFTER = 30;
// Longer than this between two positions and the bar was out of sight.
const GAP_SECONDS = 0.17;
const MAX_BAR_POINTS = 300;
// Enough of the picture around the bar to look for it in.
const AROUND = 150;

type Patch = { values: Float32Array; contrast: number };
type Match = { alike: number; x: number; y: number };

// A round patch: its radius and the places in it.
type Shape = { radius: number; places: [number, number][] };
function shapeOf(radius: number): Shape {
  const places: [number, number][] = [];
  for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) if (x * x + y * y <= radius * radius) places.push([x, y]);
  return { radius, places };
}
const RING = Array.from({ length: 32 }, (_, i): [number, number] => [Math.cos(i * Math.PI / 16), Math.sin(i * Math.PI / 16)]);

const inside = ({ width, height, left = 0, top = 0 }: Picture, { radius }: Shape, x: number, y: number) => x - left >= radius && y - top >= radius && x - left < width - radius && y - top < height - radius;

// With its own brightness and contrast taken out, so a change of light doesn't matter.
function patchAt(picture: Picture, { places }: Shape, x: number, y: number): Patch {
  const values = new Float32Array(places.length);
  const { left = 0, top = 0 } = picture;
  let mean = 0;
  for (let i = 0; i < places.length; i++) {
    const [dx, dy] = places[i]!;
    values[i] = picture.data[(y - top + dy) * picture.width + x - left + dx]!;
    mean += values[i]!;
  }
  mean /= places.length;
  let contrast = 0;
  for (let i = 0; i < values.length; i++) { values[i]! -= mean; contrast += values[i]! * values[i]!; }
  contrast = Math.sqrt(contrast);
  for (let i = 0; i < values.length; i++) values[i]! /= contrast || 1;
  return { values, contrast };
}

function alike(picture: Picture, shape: Shape, x: number, y: number, view: Float32Array): number {
  if (!inside(picture, shape, x, y)) return -1;
  const patch = patchAt(picture, shape, x, y);
  if (patch.contrast < 40) return -1;
  let sum = 0;
  for (let i = 0; i < view.length; i++) sum += patch.values[i]! * view[i]!;
  return sum;
}

function bestMatch(picture: Picture, shape: Shape, nearX: number, nearY: number, reach: number, view: Float32Array): Match {
  const cx = Math.round(nearX);
  const cy = Math.round(nearY);
  let best: Match = { alike: -1, x: cx, y: cy };
  const consider = (x: number, y: number) => { const value = alike(picture, shape, x, y, view); if (value > best.alike) best = { alike: value, x, y }; };
  for (let y = cy - reach; y <= cy + reach; y += 3) for (let x = cx - reach; x <= cx + reach; x += 3) consider(x, y);
  for (const by of [2, 1, 1]) {
    const from = best;
    for (let dy = -by; dy <= by; dy += by) for (let dx = -by; dx <= by; dx += by) consider(from.x + dx, from.y + dy);
  }
  // Between whole pixels.
  const peak = (before: number, after: number) => { const curve = before - 2 * best.alike + after; return curve < 0 ? Math.max(-0.5, Math.min(0.5, (before - after) / (2 * curve))) : 0; };
  return {
    alike: best.alike,
    x: best.x + peak(alike(picture, shape, best.x - 1, best.y, view), alike(picture, shape, best.x + 1, best.y, view)),
    y: best.y + peak(alike(picture, shape, best.x, best.y - 1, view), alike(picture, shape, best.x, best.y + 1, view))
  };
}

// Another place nearby that looks almost as much like it: choosing would be a guess.
function hasTwin(picture: Picture, shape: Shape, nearX: number, nearY: number, reach: number, view: Float32Array, match: Match): boolean {
  const cx = Math.round(nearX);
  const cy = Math.round(nearY);
  for (let y = cy - reach; y <= cy + reach; y += 3) {
    for (let x = cx - reach; x <= cx + reach; x += 3) {
      if (Math.hypot(x - match.x, y - match.y) > shape.radius && alike(picture, shape, x, y, view) > match.alike - 0.12) return true;
    }
  }
  return false;
}

export class BarTracker {
  // How the bar end has looked so far. From most cameras the sleeve turns as
  // the bar rises, so the first look alone isn't enough.
  private readonly views: Float32Array[];
  private readonly shape: Shape;
  private last: Float32Array;
  x: number;
  y: number;
  private vx = 0;
  private vy = 0;
  private lost = 0;

  constructor(picture: Picture, x: number, y: number, radius = USUAL_RADIUS) {
    radius = Math.round(Math.max(RADIUS_RANGE[0], Math.min(RADIUS_RANGE[1], radius)));
    this.shape = shapeOf(radius);
    this.x = Math.round(Math.max(radius, Math.min(picture.width - radius - 1, x)));
    this.y = Math.round(Math.max(radius, Math.min(picture.height - radius - 1, y)));
    this.last = patchAt(picture, this.shape, this.x, this.y).values;
    this.views = [this.last];
  }

  // Out of sight for about a second: it needs a new tap.
  get gone() { return this.lost > GIVE_UP_AFTER; }

  // Where the bar is in the next picture, or null when it can't be seen. It
  // never guesses.
  next(picture: Picture): { x: number; y: number } | null {
    if (this.gone) return null;
    const match = this.lost ? this.findAgain(picture) : this.followOn(picture);
    if (!match) {
      this.lost++;
      this.vx = this.vy = 0;
      return null;
    }
    this.vx = this.lost ? 0 : match.x - this.x;
    this.vy = this.lost ? 0 : match.y - this.y;
    this.x = match.x;
    this.y = match.y;
    this.lost = 0;
    const x = Math.round(match.x);
    const y = Math.round(match.y);
    if (inside(picture, this.shape, x, y)) this.last = patchAt(picture, this.shape, x, y).values;
    return { x: match.x, y: match.y };
  }

  private followOn(picture: Picture): Match | null {
    const near = bestMatch(picture, this.shape, this.x + this.vx, this.y + this.vy, 42, this.last);
    if (near.alike > 0.6) {
      // A view seen before gives the truer place: it undoes any creep.
      let known: Match | null = null;
      for (const view of this.views) {
        const match = bestMatch(picture, this.shape, near.x, near.y, 3, view);
        if (!known || match.alike > known.alike) known = match;
      }
      if (known && known.alike >= SEEN_BEFORE) return known;
    }
    if (near.alike < SAME_AS_LAST) return null;
    const x = Math.round(near.x);
    const y = Math.round(near.y);
    if (this.views.length < MAX_VIEWS && inside(picture, this.shape, x, y)) this.views.push(patchAt(picture, this.shape, x, y).values);
    return near;
  }

  private findAgain(picture: Picture): Match | null {
    const reach = Math.min(110, 30 + this.lost * 8);
    let found: Match | null = null;
    for (const view of this.views) {
      const match = bestMatch(picture, this.shape, this.x, this.y, reach, view);
      if (match.alike >= FOUND_AGAIN && (!found || match.alike > found.alike) && !hasTwin(picture, this.shape, this.x, this.y, reach, view, match)) found = match;
    }
    return found;
  }
}

// A fingertip is wider than a bar end: moves a tap to the middle of the
// roundest edge close by and gives its radius, or leaves it where it is (with
// no radius) if nothing there is round.
export function snapToRound(picture: Picture, x: number, y: number): { x: number; y: number; radius?: number } {
  const REACH = 30;
  let best = { value: 0, x, y, r: 0 };
  const at = (px: number, py: number) => picture.data[Math.round(py) * picture.width + Math.round(px)]!;
  const consider = (cx: number, cy: number, r: number) => {
    const far = Math.hypot(cx - x, cy - y);
    if (far > REACH || cx - r < 4 || cy - r < 4 || cx + r > picture.width - 4 || cy + r > picture.height - 4) return;
    let lighter = 0;
    let darker = 0;
    let sum = 0;
    for (const [c, s] of RING) {
      const edge = at(cx + c * (r + 2), cy + s * (r + 2)) - at(cx + c * (r - 2), cy + s * (r - 2));
      sum += Math.max(-40, Math.min(40, edge));
      if (edge > 6) lighter++;
      else if (edge < -6) darker++;
    }
    const value = Math.abs(sum) / 32 * Math.max(lighter, darker) / 32 * (1 - 0.4 * far / REACH);
    if (value > best.value) best = { value, x: cx, y: cy, r };
  };
  for (let cy = y - REACH; cy <= y + REACH; cy += 2) for (let cx = x - REACH; cx <= x + REACH; cx += 2) for (let r = 7; r <= 26; r += 2) consider(cx, cy, r);
  const rough = best;
  if (rough.r) for (let cy = rough.y - 2; cy <= rough.y + 2; cy++) for (let cx = rough.x - 2; cx <= rough.x + 2; cx++) for (let r = Math.max(6, rough.r - 2); r <= rough.r + 2; r++) consider(cx, cy, r);
  return best.value >= 8 ? { x: best.x, y: best.y, radius: best.r } : { x, y };
}

// The picture now showing, or a square of it around a place.
function pictureOf(video: HTMLVideoElement, canvas: HTMLCanvasElement, around?: { x: number; y: number }): Picture | null {
  const scale = Math.min(1, SHORT_SIDE / Math.min(video.videoWidth, video.videoHeight));
  const allWide = Math.round(video.videoWidth * scale);
  const allTall = Math.round(video.videoHeight * scale);
  const width = around ? Math.min(allWide, AROUND * 2) : allWide;
  const height = around ? Math.min(allTall, AROUND * 2) : allTall;
  const left = around ? Math.max(0, Math.min(allWide - width, Math.round(around.x) - AROUND)) : 0;
  const top = around ? Math.max(0, Math.min(allTall - height, Math.round(around.y) - AROUND)) : 0;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  if (!g || !width || !height) return null;
  g.drawImage(video, left / scale, top / scale, width / scale, height / scale, 0, 0, width, height);
  const pixels = g.getImageData(0, 0, width, height).data;
  const data = new Float32Array(width * height);
  for (let i = 0; i < data.length; i++) data[i] = pixels[i * 4]! * 0.3 + pixels[i * 4 + 1]! * 0.59 + pixels[i * 4 + 2]! * 0.11;
  return { data, width, height, left, top };
}

// The next frame of a playing video: its time, and how many have been shown.
// null once the video has ended or stopped.
function nextFrame(video: HTMLVideoElement): Promise<{ t: number; shown: number | null } | null> {
  return new Promise((resolve) => {
    if (video.ended || video.paused) return resolve(null);
    const finish = (frame: { t: number; shown: number | null } | null) => {
      clearInterval(watch);
      video.removeEventListener("ended", stop);
      video.removeEventListener("pause", stop);
      resolve(frame);
    };
    const stop = () => finish(null);
    let waited = 0;
    // A hidden tab shows no frames; that isn't the video having stopped.
    const watch = setInterval(() => { if (!document.hidden && ++waited >= 5) stop(); }, 1000);
    video.addEventListener("ended", stop);
    video.addEventListener("pause", stop);
    if (typeof video.requestVideoFrameCallback === "function") video.requestVideoFrameCallback((_, frame) => finish({ t: frame.mediaTime, shown: frame.presentedFrames }));
    else requestAnimationFrame(() => finish({ t: video.currentTime, shown: null }));
  });
}

function seekTo(video: HTMLVideoElement, seconds: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); video.removeEventListener("seeked", done); resolve(); };
    const timer = setTimeout(done, 5000);
    video.addEventListener("seeked", done);
    video.currentTime = seconds;
  });
}

type Following = { stopped: () => boolean; onProgress: (share: number) => void };
const SPEEDS = [1, 0.5, 0.25];
// Plays the video on from the tapped frame and follows the bar through it. A
// device that misses frames would lose the bar, so the video is slowed until it
// keeps up. `complete` is false when part of the line is missing; null means it
// was stopped.
export async function followBar(video: HTMLVideoElement, tap: { x: number; y: number }, { stopped, onProgress }: Following): Promise<{ path: BarPoint[]; complete: boolean } | null> {
  const first = pictureOf(video, document.createElement("canvas"));
  if (!first) throw new Error("no_picture");
  const { width, height } = first;
  const from = video.currentTime;
  const middle = snapToRound(first, tap.x * width, tap.y * height);
  const canvas = document.createElement("canvas");
  let tracker = new BarTracker(first, middle.x, middle.y, middle.radius);
  let path: BarPoint[] = [];
  let speed = 0;
  try {
    for (let again = true; again;) {
      again = false;
      tracker = new BarTracker(first, middle.x, middle.y, middle.radius);
      path = [{ t: from, x: middle.x / width, y: middle.y / height }];
      let shownBefore: number | null = null;
      let seen = 0;
      let missed = 0;
      video.muted = true;
      video.playbackRate = SPEEDS[speed]!;
      // Not waited for: by the time it answers, the first frames have gone by.
      video.play().catch(() => video.pause());
      while (!tracker.gone) {
        const frame = await nextFrame(video);
        if (stopped()) return null;
        if (!frame) break;
        const { t, shown } = frame;
        if (shown !== null) missed += shownBefore !== null ? Math.max(0, shown - shownBefore - 1) : Math.floor((t - from) * 30 / 2);
        shownBefore = shown;
        if (++seen === 10) {
          if (missed > 2 && speed < SPEEDS.length - 1) {
            video.playbackRate = SPEEDS[++speed]!;
            // Early on, going back for what was missed costs little.
            again = t - from < 2;
            if (again) break;
          }
          seen = missed = 0;
        }
        if (t <= path[path.length - 1]!.t) continue;
        const picture = pictureOf(video, canvas, tracker);
        const at = picture && tracker.next(picture);
        if (at) path.push({ t, x: at.x / width, y: at.y / height });
        onProgress((t - from) / Math.max(0.1, video.duration - from));
      }
      if (again) {
        video.pause();
        await seekTo(video, from);
        if (stopped()) return null;
      }
    }
  } finally {
    if (!stopped()) video.pause();
  }
  return { path, complete: !tracker.gone && runsOf(path).length === 1 && video.duration - path[path.length - 1]!.t < 1 };
}

// The path split into reps, by where the bar turns round. It works for lifts
// that start at the top (squat, bench) or on the floor (deadlift).
export function repsOf(path: BarPoint[]): Rep[] {
  const y = path.map((p) => p.y);
  const top = Math.min(...y);
  const bottom = Math.max(...y);
  const range = bottom - top;
  if (path.length < 5 || range < 0.04) return [];
  const turns: { at: number; top: boolean }[] = [];
  let lowest = 0;
  let highest = 0;
  let going = 0; // 1 down, -1 up
  for (let i = 0; i < y.length; i++) {
    if (y[i]! > y[lowest]!) lowest = i;
    if (y[i]! < y[highest]!) highest = i;
    if (going >= 0 && y[lowest]! - y[i]! >= range * 0.4) { turns.push({ at: lowest, top: false }); going = -1; highest = i; }
    else if (going <= 0 && y[i]! - y[highest]! >= range * 0.4) { turns.push({ at: highest, top: true }); going = 1; lowest = i; }
  }
  if (going) turns.push(going > 0 ? { at: lowest, top: false } : { at: highest, top: true });
  // Reps run from rest to rest: the end the clip starts and finishes at, or
  // else the end where the bar spends longer.
  const nearTop = (value: number) => value < top + range * 0.15;
  const nearBottom = (value: number) => value > bottom - range * 0.15;
  const first = y[0]!;
  const final = y[y.length - 1]!;
  const restsAtTop = nearTop(first) && nearTop(final) ? true
    : nearBottom(first) && nearBottom(final) ? false
    : y.filter(nearTop).length >= y.filter(nearBottom).length;
  const reps: Rep[] = [];
  turns.forEach((turn, i) => {
    if (turn.top === restsAtTop) return;
    const before = turns[i - 1];
    const after = turns[i + 1];
    let from = turn.at;
    let to = turn.at;
    // Standing about between reps isn't part of either.
    while (from > (before?.at ?? 0) && !(before && Math.abs(y[from]! - y[before.at]!) <= range * 0.08)) from--;
    while (to < (after?.at ?? y.length - 1) && !(after && Math.abs(y[to]! - y[after.at]!) <= range * 0.08)) to++;
    reps.push({ from, to });
  });
  return reps;
}

// The rep to show at a moment: the one under way, else the last one finished,
// else the first.
export function repAt(path: BarPoint[], reps: Rep[], seconds: number): number {
  let current = 0;
  reps.forEach((rep, i) => { if (path[rep.from]!.t <= seconds + 0.02) current = i; });
  return current;
}

// The path as unbroken runs: where the bar was out of sight there's a gap.
export function runsOf(path: BarPoint[]): BarPoint[][] {
  const span = path.length > 1 ? path[path.length - 1]!.t - path[0]!.t : 0;
  const gap = Math.max(GAP_SECONDS, span / Math.max(1, path.length - 1) * 2.5);
  const runs: BarPoint[][] = [];
  path.forEach((p, i) => { if (i && p.t - path[i - 1]!.t <= gap) runs[runs.length - 1]!.push(p); else runs.push([p]); });
  return runs;
}

// Few enough points to save, evenly spread.
export function thinned(path: BarPoint[]): BarPoint[] {
  const every = Math.max(1, (path.length - 1) / (MAX_BAR_POINTS - 1));
  const kept = path.length <= MAX_BAR_POINTS ? path : Array.from({ length: MAX_BAR_POINTS }, (_, i) => path[Math.round(i * every)]!);
  const round = (value: number, by: number) => Math.round(value * by) / by;
  return kept.map((p) => ({ t: round(p.t, 1e3), x: round(p.x, 1e4), y: round(p.y, 1e4) }));
}
