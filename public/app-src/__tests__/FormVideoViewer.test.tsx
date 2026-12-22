// The form video viewer: angle maths, what a coach can mark, and what an
// athlete sees of it.
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

import { FormVideoViewer } from "../components/FormVideoViewer";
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
let onFrame: (() => void) | null = null;
Object.assign(media, { requestVideoFrameCallback: (callback: () => void) => { onFrame = callback; return 1; }, cancelVideoFrameCallback: () => { onFrame = null; } });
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
