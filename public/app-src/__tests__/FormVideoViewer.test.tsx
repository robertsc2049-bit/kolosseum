// The form video viewer: angle maths, what a coach can mark, and what an
// athlete sees of it.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { FormVideoViewer } from "../components/FormVideoViewer";
import { type BarPoint, BarTracker, type Picture, repAt, repsOf, runsOf, snapToRound, thinned } from "../utils/barPath";
import { type MarkedFrame, type SideVotes, angleOf, clock, markedFrameFrom, missingJoints, pointsFrom, smoothed } from "../utils/poseAngles";

// jsdom has no real player: enough of one to pause, seek and know its size.
const media = window.HTMLMediaElement.prototype;
let now = 0;
let paused = true;
Object.defineProperties(media, {
  currentTime: { configurable: true, get: () => now, set: (value: number) => { now = value; } },
  duration: { configurable: true, get: () => 10 },
  readyState: { configurable: true, get: () => 4 },
  paused: { configurable: true, get: () => paused }
});
let onFrame: ((now?: number, frame?: { mediaTime: number; presentedFrames: number }) => void) | null = null;
Object.assign(media, { requestVideoFrameCallback: (callback: NonNullable<typeof onFrame>) => { onFrame = callback; return 1; }, cancelVideoFrameCallback: () => { onFrame = null; } });
media.play = async function play() { paused = false; fireEvent.play(this); };
media.pause = function pause() { if (!paused) { paused = true; fireEvent.pause(this); } };

test.beforeEach(() => { now = 0; paused = true; });
test.afterEach(() => { cleanup(); });

const landmarks = (visible: number, hidden: number) => Array.from({ length: 33 }, (_, i) => ({ x: i / 100, y: i / 50, visibility: i % 2 === 1 ? visible : hidden }));

test("an angle is measured in the picture's real shape, not the 0-1 square", () => {
  // A right angle at the knee in a picture half as wide as it is tall.
  const points = { hip: { x: 0.5, y: 0.2 }, knee: { x: 0.5, y: 0.5 }, ankle: { x: 0.9, y: 0.5 } };
  assert.equal(Math.round(angleOf(points, "knee", 0.5)!), 90);
  const bent = { hip: { x: 0.5, y: 0.4 }, knee: { x: 0.5, y: 0.5 }, ankle: { x: 0.7, y: 0.6 } };
  assert.equal(Math.round(angleOf(bent, "knee", 0.5)!), 135, "0.2 of the width is as far as 0.1 of the height here");
  assert.equal(angleOf({ hip: points.hip, knee: points.knee }, "knee", 0.5), null, "no angle without all three joints");
});

test("the figure uses the side facing the camera and leaves out joints it isn't sure of", () => {
  const votes: SideVotes = [0, 0];
  const left = pointsFrom(landmarks(0.9, 0.2), votes);
  assert.equal(left.knee?.x, 0.25);
  // One odd frame doesn't flip the figure to the other side.
  assert.equal(pointsFrom(landmarks(0.6, 0.7), votes).knee?.x, 0.25);
  assert.deepEqual(pointsFrom(landmarks(0.3, 0.1), [0, 0]), {});
  assert.deepEqual(pointsFrom(undefined, [0, 0]), {});
});

test("small movements are evened out, a jump is taken as it is, and a lost joint goes", () => {
  const before = { hip: { x: 0.5, y: 0.5 }, knee: { x: 0.5, y: 0.5 }, ankle: { x: 0.1, y: 0.1 } };
  const after = smoothed(before, { hip: { x: 0.51, y: 0.5 }, knee: { x: 0.9, y: 0.5 } });
  assert.equal(after.hip!.x.toFixed(3), "0.507");
  assert.equal(after.knee!.x, 0.9);
  assert.equal(after.ankle, undefined);
});

test("only joints an angle on screen needs are asked for", () => {
  assert.deepEqual(missingJoints({ hip: { x: 0, y: 0 } }, ["knee"]), ["knee", "ankle"]);
  assert.deepEqual(missingJoints({}, []), []);
});

test("clock and saved moments read back safely", () => {
  assert.equal(clock(5.18), "0:05.2");
  assert.equal(clock(59.97), "1:00.0");
  assert.equal(markedFrameFrom(null), null);
  assert.equal(markedFrameFrom({ time_seconds: "5" }), null);
  assert.deepEqual(markedFrameFrom({ time_seconds: 5 }), { time_seconds: 5, points: {}, angles: [] });
});

test("slow motion and frame stepping work for everyone, silent when slowed", () => {
  render(<FormVideoViewer src="/x" label="Squat video" />);
  const video = document.querySelector("video")!;
  fireEvent.click(screen.getByRole("button", { name: "0.25x" }));
  assert.equal(video.playbackRate, 0.25);
  assert.equal(video.muted, true);
  fireEvent.click(screen.getByRole("button", { name: "Forward one frame" }));
  assert.equal(Math.round(now * 30), 1);
  fireEvent.click(screen.getByRole("button", { name: "Forward one frame" }));
  assert.equal(Math.round(now * 30), 2);
  fireEvent.click(screen.getByRole("button", { name: "Back one frame" }));
  assert.equal(Math.round(now * 30), 1);
});

test("an athlete gets no lines or marking controls", () => {
  render(<FormVideoViewer src="/x" label="Squat video" />);
  assert.equal(screen.queryByRole("button", { name: "Lines" }) === null, true);
  assert.equal(screen.queryByRole("button", { name: "Add this moment to feedback" }) === null, true);
});

test("a coach marks the moment showing", () => {
  let marked: MarkedFrame | null = null;
  render(<FormVideoViewer src="/x" label="Squat video" canMark onMark={(frame) => { marked = frame; }} />);
  now = 5.1804;
  fireEvent.click(screen.getByRole("button", { name: "Add this moment to feedback" }));
  assert.deepEqual(marked, { time_seconds: 5.18, points: {}, angles: [] });
});

test("showing a saved moment pauses the video there, and again each time it's asked for", async () => {
  const frame: MarkedFrame = { time_seconds: 3.5, points: {}, angles: [] };
  const { rerender } = render(<FormVideoViewer src="/x" label="Squat video" />);
  await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Play" })); });
  assert.equal(paused, false);
  now = 2;
  act(() => onFrame?.());
  assert.equal((screen.getByLabelText("Position in video") as HTMLInputElement).value, "2", "the slider follows the video");
  rerender(<FormVideoViewer src="/x" label="Squat video" show={{ frame }} />);
  assert.equal(paused, true);
  assert.equal(now, 3.5);
  now = 8;
  rerender(<FormVideoViewer src="/x" label="Squat video" show={{ frame }} />);
  assert.equal(now, 3.5);
});

test("a video this browser can't play falls back to the browser's own player", () => {
  render(<FormVideoViewer src="/x" label="Squat video" />);
  fireEvent.error(document.querySelector("video")!);
  assert.equal(document.querySelector("video")!.controls, true);
});

// ---- Bar path ----
// A made-up gym: a patterned wall, and a bar end (dark disc, bright rim, a
// stripe that turns as the bar moves, as a real sleeve does from an angle).
const WIDE = 200;
const TALL = 320;
const WALL = Float32Array.from({ length: WIDE * TALL }, (_, i) => {
  const x = i % WIDE;
  const y = Math.floor(i / WIDE);
  return 90 + 30 * Math.sin(x * 0.23 + y * 0.11) + 25 * Math.sin(x * 0.07 - y * 0.31) + 12 * Math.sin(x * y * 0.013);
});
function gym(barX: number, barY: number, turn = 0, hidden = false): Picture {
  const data = WALL.slice();
  if (hidden) return { data, width: WIDE, height: TALL };
  for (let y = Math.max(0, Math.floor(barY - 15)); y < Math.min(TALL, barY + 15); y++) {
    for (let x = Math.max(0, Math.floor(barX - 15)); x < Math.min(WIDE, barX + 15); x++) {
      let value = data[y * WIDE + x]!;
      if (Math.hypot(x - barX, y - barY) < 15) {
        // Soft edges, as a camera gives: each pixel is the average of a few places in it.
        let sum = 0;
        for (const ox of [-0.375, -0.125, 0.125, 0.375]) {
          for (const oy of [-0.375, -0.125, 0.125, 0.375]) {
            const dx = x + ox - barX;
            const dy = y + oy - barY;
            const far = Math.hypot(dx, dy);
            sum += far >= 13 ? value : far > 10 ? 235 : Math.abs(dx * Math.sin(turn) - dy * Math.cos(turn)) < 2.5 ? 150 : 25;
          }
        }
        value = sum / 16;
      }
      data[y * WIDE + x] = value;
    }
  }
  return { data, width: WIDE, height: TALL };
}
// Down and up again, `reps` times, resting at the top (or on the floor).
const lift = (seconds: number, reps = 3, fromFloor = false) => {
  const each = 3;
  const into = seconds >= reps * each ? 0 : Math.max(0, Math.min(1, (seconds % each - 0.5) / 2));
  const moved = (1 - Math.cos(into * Math.PI * 2)) / 2;
  return fromFloor ? 0.75 - moved * 0.4 : 0.3 + moved * 0.4;
};
const pathOf = (yAt: (t: number) => number, seconds: number): BarPoint[] => Array.from({ length: Math.round(seconds * 30) }, (_, i) => ({ t: i / 30, x: 0.5, y: yAt(i / 30) + 0.002 * Math.sin(i * 1.7) }));

test("the bar is followed through a rep while its end turns, close to where it is", () => {
  const at = (i: number) => ({ x: 100 + 6 * Math.sin(i / 9), y: 60 + 90 * (1 - Math.cos(i / 30 * Math.PI)), turn: i / 25 });
  const from = at(0);
  const tracker = new BarTracker(gym(from.x, from.y, 0), from.x, from.y, 13);
  for (let i = 1; i <= 60; i++) {
    const real = at(i);
    const seen = tracker.next(gym(real.x, real.y, real.turn));
    assert.ok(seen && Math.hypot(seen.x - real.x, seen.y - real.y) < 2, `frame ${i}: ${JSON.stringify(seen)} for ${real.x},${real.y}`);
  }
});

test("a hidden bar is a gap, never a guess; it's found again, and given up on after a second", () => {
  const tracker = new BarTracker(gym(100, 100), 100, 100, 13);
  for (let i = 0; i < 8; i++) assert.equal(tracker.next(gym(100, 100, 0, true)), null);
  const back = tracker.next(gym(104, 112));
  assert.ok(back && Math.hypot(back.x - 104, back.y - 112) < 2);
  for (let i = 0; i < 31; i++) assert.equal(tracker.next(gym(0, 0, 0, true)), null);
  assert.equal(tracker.gone, true);
  assert.equal(tracker.next(gym(104, 112)), null, "needs a new tap");
});

test("a tap near the bar end moves to its middle", () => {
  for (const [dx, dy] of [[0, 0], [12, -9], [-14, 8]] as const) {
    const snapped = snapToRound(gym(100, 100), 100 + dx, 100 + dy);
    assert.ok(Math.hypot(snapped.x - 100, snapped.y - 100) <= 2, JSON.stringify([dx, dy, snapped]));
  }
  const flat: Picture = { data: new Float32Array(WIDE * TALL).fill(80), width: WIDE, height: TALL };
  assert.deepEqual(snapToRound(flat, 50, 60), { x: 50, y: 60 });
});

test("squats split into reps from the top, deadlifts from the floor", () => {
  const squats = pathOf((t) => lift(t), 9);
  const reps = repsOf(squats);
  assert.equal(reps.length, 3);
  reps.forEach((rep, i) => {
    assert.ok(Math.abs(squats[rep.from]!.t - (i * 3 + 0.8)) < 0.35 && Math.abs(squats[rep.to]!.t - (i * 3 + 2.2)) < 0.35, `rep ${i + 1}: ${squats[rep.from]!.t}-${squats[rep.to]!.t}`);
    if (i) assert.ok(rep.from >= reps[i - 1]!.to, "reps don't overlap");
  });
  assert.equal(repAt(squats, reps, 0), 0);
  assert.equal(repAt(squats, reps, 4.5), 1);
  assert.equal(repAt(squats, reps, 9), 2);

  const pulls = pathOf((t) => lift(t, 3, true), 9);
  const pullReps = repsOf(pulls);
  assert.equal(pullReps.length, 3);
  for (const rep of pullReps) assert.ok(pulls[rep.from]!.y > 0.7 && pulls[rep.to]!.y > 0.7, "floor to floor");
});

test("a clip that starts or ends part way through still splits, and standing still isn't a rep", () => {
  const cut = pathOf((t) => lift(t + 1.5), 7.5); // starts at the bottom of the first squat
  assert.equal(repsOf(cut).length, 3);
  assert.deepEqual(repsOf(pathOf(() => 0.4, 5)), []);
  assert.deepEqual(repsOf([]), []);
});

test("the line breaks where the bar was out of sight, and is thinned to save", () => {
  const all = pathOf((t) => lift(t), 9);
  assert.equal(runsOf(all).length, 1);
  assert.equal(runsOf(all.filter((p) => p.t < 2 || p.t > 2.5)).length, 2);
  const long = thinned(pathOf((t) => lift(t), 30));
  assert.equal(long.length, 300);
  assert.equal(long[299]!.t, 29.967);
  assert.equal(runsOf(long).length, 1);
});

test("a coach taps the bar once, sees one rep at a time, and sends that rep", async () => {
  const canvas = window.HTMLCanvasElement.prototype;
  const realContext = canvas.getContext;
  let from = { left: 0, top: 0, wide: 0, tall: 0 };
  const nothing = () => undefined;
  // Brightness of the made-up gym at the video's time; drawing calls do nothing.
  canvas.getContext = function getContext(this: HTMLCanvasElement) {
    return new Proxy({}, {
      get: (_, name) => name === "drawImage" ? (_video: unknown, left: number, top: number, wide: number, tall: number) => { from = { left, top, wide, tall }; } : name === "getImageData" ? () => {
        const picture = gym(100, lift(now) * TALL);
        const data = new Uint8ClampedArray(from.wide * from.tall * 4);
        for (let i = 0; i < from.wide * from.tall; i++) data.fill(picture.data[(from.top + Math.floor(i / from.wide)) * WIDE + from.left + i % from.wide]!, i * 4, i * 4 + 3);
        return { data };
      } : name === "measureText" ? () => ({ width: 10 }) : nothing,
      set: () => true
    });
  } as unknown as typeof canvas.getContext;
  const size = (name: string, value: number, on: object) => Object.defineProperty(on, name, { configurable: true, get: () => value });
  const marks: MarkedFrame[] = [];
  try {
    render(<FormVideoViewer src="/x" label="Squat video" canMark onMark={(frame) => marks.push(frame)} />);
    const video = document.querySelector("video")!;
    for (const [name, value] of [["videoWidth", WIDE], ["videoHeight", TALL], ["clientWidth", WIDE], ["clientHeight", TALL]] as const) size(name, value, video);
    const surface = document.querySelector("canvas")!;
    now = 4.5;
    fireEvent.click(screen.getByRole("button", { name: "Bar path" }));
    assert.ok(screen.getByText("Tap the end of the bar"));
    assert.equal(now, 0, "from the start of the clip");
    fireEvent.click(screen.getByRole("button", { name: "0.5x" }));
    await act(async () => {
      surface.dispatchEvent(Object.assign(new window.MouseEvent("pointerdown", { bubbles: true, clientX: 104, clientY: lift(0) * TALL - 5 })));
      await new Promise((resolve) => setImmediate(resolve));
      fireEvent.click(screen.getByRole("button", { name: "0.25x" }));
      assert.deepEqual([video.playbackRate, video.muted], [1, true], "the coach's speed waits until it's done");
      // Play it through, a frame at a time.
      for (let i = 1; i <= 290; i++) {
        await new Promise((resolve) => setImmediate(resolve));
        now = i / 30;
        const frame = onFrame;
        onFrame = null;
        frame?.(0, { mediaTime: now, presentedFrames: i });
      }
      await new Promise((resolve) => setImmediate(resolve));
      fireEvent(video, new window.Event("ended"));
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const pressed = () => [1, 2, 3].filter((n) => screen.getByRole("button", { name: `Rep ${n}` }).getAttribute("aria-pressed") === "true");
    assert.deepEqual(pressed(), [1], "the rep on screen");
    assert.deepEqual([now, paused, video.playbackRate, video.muted], [0, true, 0.25, true], "back at the tap, at the coach's own speed");
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Rep 3" })); fireEvent.seeked(video); });
    assert.ok(now > 6 && now < 7.2, String(now));
    assert.deepEqual(pressed(), [3]);
    fireEvent.click(screen.getByRole("button", { name: "Add this moment to feedback" }));
    const bar = marks[0]!.bar!;
    assert.ok(bar[0]!.t > 6 && bar.length > 20, "only the third rep is sent");
    assert.deepEqual(markedFrameFrom({ ...marks[0] })!.bar, bar);
  } finally {
    canvas.getContext = realContext;
  }
});
