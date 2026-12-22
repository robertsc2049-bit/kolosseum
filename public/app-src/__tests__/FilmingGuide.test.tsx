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
    ["Back squat", "squat"], ["Bulgarian split squat", "lunge"], ["Walking lunge", "lunge"], ["Side lunge stretch", undefined], ["Lateral lunge", undefined], ["Wall ball", "wallball"], ["Dumbbell thruster", "wallball"], ["Muscle-up", "muscleup"], ["Kipping pull-up", "pullup"], ["Chin-up", "pullup"], ["Ring dip", "dip"], ["Machine dip", undefined], ["Push jerk", "olympic"], ["Squat clean", "olympic"], ["Overhead squat", "squat"], ["Power snatch", "olympic"], ["Snatch-grip deadlift", "deadlift"], ["Romanian deadlift", "deadlift"],
    ["Close-grip bench press", "bench"], ["Floor press", "bench"], ["Push press", "overhead"], ["Clean and jerk", "olympic"], ["Rack pull", "deadlift"], ["Pin press", "bench"], ["Low-incline dumbbell press", "bench"], ["Strongman log press", "overhead"], ["Leg press", undefined], ["Machine chest press", undefined], ["Bench dip", undefined]
  ] as const) assert.equal(liftFor(exercise)?.id, lift, exercise);
});

test("the lift on screen leads; without one only the full guide shows", () => {
  const { container, rerender } = render(<FilmingGuide exercise="Back squat" />);
  const lead = () => container.querySelector(".filming-guide-lead")?.textContent ?? "";
  assert.match(lead(), /^Depth: corner view, phone level with the top of your knee at the bottom of the squat\.Bar path: side view, phone at hip height\./u);
  assert.equal(container.querySelector("details.current[open] summary")?.textContent, "Squat");
  rerender(<FilmingGuide exercise="Bench press" />);
  assert.match(lead(), /^Bar touch and lockout: corner view from the foot end, phone level with your chest\.Bar path: side view,/u);
  rerender(<FilmingGuide exercise="Romanian deadlift" />);
  assert.match(lead(), /^Lockout: corner view,/u);
  rerender(<FilmingGuide exercise="Leg press" />);
  assert.match(lead(), /^Corner view, phone level with the middle of the movement\./u);
  rerender(<FilmingGuide />);
  assert.equal(lead(), "");
  assert.equal(container.querySelectorAll("details details[open]").length, 0, "every lift is folded");
});

test("the size limit it gives is the one the upload has", () => {
  const { container } = render(<FilmingGuide />);
  assert.match(container.textContent!, /over 50 MB/u);
  assert.match(fs.readFileSync("src/api/video_submission_storage.ts", "utf8"), /MAX_VIDEO_BYTES = 50 \* 1024 \* 1024/u);
});
