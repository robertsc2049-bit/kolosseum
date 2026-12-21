// A coach sees what their athlete can train with, and which exercises on the
// programme don't fit it (live walk 21 Dec: a bands-only footballer was given
// trap-bar deadlifts and nobody was told).
import assert from "node:assert/strict";
import test from "node:test";

import React from "react";
import { cleanup, render, screen } from "@testing-library/react";

import { AthleteEquipmentView } from "../screens/coach/AthleteEquipmentView";

function installMock(body: Record<string, unknown>, status = 200) {
  globalThis.fetch = (async () => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) })) as unknown as typeof fetch;
}

test.afterEach(() => cleanup());

test("names the kit they have and the exercises that need more", async () => {
  installMock({ ok: true, given: true, equipment: ["Resistance band"], cannot_do: [{ exercise_id: "trap_bar_deadlift", name: "Trap-bar deadlift", missing: ["Trap bar"] }] });
  render(<AthleteEquipmentView athleteUserId="athlete_a" />);
  assert.ok(await screen.findByText("Resistance band"));
  assert.ok(screen.getByText("1 exercise on their programme needs kit they don't have:"));
  assert.ok(screen.getByText("Trap-bar deadlift (trap bar)"));
});

test("an athlete who hasn't said is assumed to have a full gym, and says so", async () => {
  installMock({ ok: true, given: false, equipment: [], cannot_do: [] });
  render(<AthleteEquipmentView athleteUserId="athlete_b" />);
  assert.ok(await screen.findByText("They haven't said what they have, so a full gym is assumed."));
  assert.equal(screen.queryByRole("list"), null);
});
