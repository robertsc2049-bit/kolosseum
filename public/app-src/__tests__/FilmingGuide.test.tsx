// How to film a lift: the right height for the exercise on screen.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import React from "react";
import { cleanup, render } from "@testing-library/react";

import { FilmingGuide, liftFor } from "../components/FilmingGuide";

test.afterEach(() => { cleanup(); });

test("each lift gets its own camera height, and other exercises a general one", () => {
  for (const [exercise, lift] of [
    ["Back squat", "squat"], ["Bulgarian split squat", "squat"], ["Squat clean", "olympic"], ["Power snatch", "olympic"], ["Snatch-grip deadlift", "deadlift"], ["Romanian deadlift", "deadlift"],
    ["Close-grip bench press", "bench"], ["Floor press", "bench"], ["Push press", "overhead"], ["Clean and jerk", "olympic"], ["Rack pull", "deadlift"], ["Pin press", "bench"], ["Low-incline dumbbell press", "bench"], ["Strongman log press", "overhead"], ["Leg press", undefined], ["Machine chest press", undefined], ["Pull-up", undefined], ["Bench dip", undefined]
  ] as const) assert.equal(liftFor(exercise)?.id, lift, exercise);
});

test("the lift on screen leads; without one only the full guide shows", () => {
  const { container, rerender } = render(<FilmingGuide exercise="Back squat" />);
  const lead = () => [...container.querySelectorAll(".filming-guide > p")].map((p) => p.textContent).join(" ");
  assert.match(lead(), /^Side view shows bar path\. Corner view shows depth, your knees and your feet\. Phone at hip height, about 3 to 5 metres away/u);
  assert.equal(container.querySelector("dl .current dt")?.textContent, "Squat");
  rerender(<FilmingGuide exercise="Bench press" />);
  assert.match(lead(), /^Side view shows bar path, where the bar touches, your arch and your feet\. Corner view shows your elbows, wrists and grip\. Phone level with the bar halfway up,/u);
  assert.match(container.textContent!, /Foot end: for an even press\./u);
  rerender(<FilmingGuide exercise="Pull-up" />);
  assert.match(lead(), /Phone level with the middle of the movement,/u);
  rerender(<FilmingGuide />);
  assert.equal(lead(), "");
  assert.equal(container.querySelectorAll("details").length, 1);
});

test("the size limit it gives is the one the upload has", () => {
  const { container } = render(<FilmingGuide />);
  assert.match(container.textContent!, /over 50 MB/u);
  assert.match(fs.readFileSync("src/api/video_submission_storage.ts", "utf8"), /MAX_VIDEO_BYTES = 50 \* 1024 \* 1024/u);
});
