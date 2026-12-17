// Live walk 17 Dec: reloading an open athlete profile dropped the coach back
// on the roster about half the time. Restoring the address clicks the
// Athletes menu item, and that click closed the profile it had just opened.
// Only a real tap may close it; the bare roster address closes it through
// kolosseum:close-place instead.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const shell = fs.readFileSync(new URL("../public/app/core/shell.js", import.meta.url), "utf8");
const athletes = fs.readFileSync(new URL("../public/app/coach/athletes.js", import.meta.url), "utf8");
const routes = fs.readFileSync(new URL("../public/app/route_bootstrap.js", import.meta.url), "utf8");

test("only a real tap on Athletes closes an open profile", () => {
  assert.match(shell, /event\.isTrusted && button\.dataset\.view === "athletes" && state\.selectedCoachAthleteId\) coachPart\(\)\?\.closeAthleteProfile\(\)/u);
});

test("restoring the address still clicks the menu item, so the guard is what keeps the profile open", () => {
  assert.match(routes, /document\.querySelector\(`\[data-view="\$\{escapeSelector\(route\.view\)\}"\]`\)\?\.click\(\)/u);
});

test("going to the bare roster address still closes the profile", () => {
  assert.match(athletes, /event\.detail\?\.view === "athletes" && !event\.detail\.opening && state\.selectedCoachAthleteId\) closeAthleteProfile\(\)/u);
});
