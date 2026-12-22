import React from "react";

// How to film a lift so a coach can judge it, and so the lines and bar path
// in the form video viewer work. The heights put the camera level with the
// middle of the bar's travel, where the picture is distorted least. The side
// view is for bar path; the corner view is for depth and position.
type Lift = Readonly<{ id: string; name: string; is: RegExp; height: string; side?: string; corner: string; also: string }>;

// First match wins: a squat clean is filmed as a clean.
const LIFTS: readonly Lift[] = [
  { id: "deadlift", name: "Deadlift", is: /deadlift|\b(block|rack) pull/iu, height: "just above knee height", corner: "your hips and start position, which the plates can hide from the side", also: "Keep the floor and the plates in the picture, so the start of the pull shows." },
  { id: "olympic", name: "Snatch and clean", is: /\b(snatch|clean)/iu, height: "waist height", corner: "how you catch the bar, your knees and your feet", also: "Leave room above for the bar at arm's length, and stand further back if you need to." },
  { id: "overhead", name: "Overhead press and jerk", is: /\b(overhead press|push press|military press|shoulder press|strict press|log press|axle bar press|circus dumbbell press|viking press|jerk)/iu, height: "level with your head", corner: "your elbows, and whether the bar stays level", also: "Leave room above for the bar at arm's length." },
  { id: "bench", name: "Bench press", is: /\b((bench|floor|pin|spoto) press|(incline|decline)( dumbbell)? press)/iu, height: "level with the bar halfway up", side: "bar path, where the bar touches, your arch and your feet", corner: "your elbows, wrists and grip", also: "Turn the phone on its side. Keep your feet, your shoulders and the bar in the picture." },
  { id: "squat", name: "Squat", is: /squat/iu, height: "hip height", corner: "depth, your knees and your feet", also: "Keep your feet and the bar in the picture from standing to the bottom." }
];

export function liftFor(exercise: string): Lift | null {
  return LIFTS.find((lift) => lift.is.test(exercise)) ?? null;
}

// From above: where the lifter, the bar and the two camera spots are.
function WhereToStand() {
  return (
    <svg className="filming-guide-plan" viewBox="0 0 330 190" role="img" aria-label="Seen from above: the side view is straight out from the end of the bar, for bar path. The corner view is halfway between the side and the front, for depth.">
      <g className="sight">
        <path d="M232 62H140" />
        <path d="M196 146 118 80" />
      </g>
      <g className="bar">
        <path d="M22 62h112" />
        <path className="plate" d="M36 42v40M120 42v40" />
      </g>
      <circle className="lifter" cx="78" cy="62" r="13" />
      <path className="facing" d="M78 82v18m-6-7 6 7 6-7" />
      <text x="78" y="120" textAnchor="middle">Facing this way</text>
      <rect className="phone best" x="234" y="50" width="12" height="24" rx="3" />
      <text x="254" y="60"><tspan className="strong">Side</tspan><tspan x="254" dy="20">Bar path</tspan></text>
      <rect className="phone" x="196" y="140" width="12" height="24" rx="3" transform="rotate(40 202 152)" />
      <text x="222" y="152"><tspan className="strong">Corner</tspan><tspan x="222" dy="20">Depth</tspan></text>
    </svg>
  );
}

// The bench from above: lying down, "the front" is the foot end.
function BenchFromAbove() {
  return (
    <svg className="filming-guide-plan" viewBox="0 0 330 230" role="img" aria-label="A bench press seen from above. Side view: straight out from the end of the bar. Corner view: halfway between the side and your feet. Foot end: straight on, past your feet.">
      <g className="sight">
        <path d="M218 62H140" />
        <path d="M184 146 118 80" />
        <path d="M78 190v-28" />
      </g>
      <rect className="phone" x="62" y="22" width="32" height="96" rx="4" />
      <circle className="lifter" cx="78" cy="38" r="11" />
      <path className="body" d="M78 60v50M78 110 58 146M78 110l20 36" />
      <g className="bar">
        <path d="M22 62h112" />
        <path className="plate" d="M36 42v40M120 42v40" />
      </g>
      <rect className="phone best" x="222" y="50" width="12" height="24" rx="3" />
      <text x="242" y="60"><tspan className="strong">Side</tspan><tspan x="242" dy="20">Bar path</tspan></text>
      <rect className="phone" x="184" y="140" width="12" height="24" rx="3" transform="rotate(45 190 152)" />
      <text x="212" y="152"><tspan className="strong">Corner</tspan><tspan x="212" dy="20">Elbows</tspan></text>
      <rect className="phone" x="66" y="196" width="24" height="12" rx="3" />
      <text x="100" y="202"><tspan className="strong">Foot end</tspan><tspan x="100" dy="20">Bar level</tspan></text>
    </svg>
  );
}

export function FilmingGuide({ exercise = "" }: { exercise?: string }) {
  const lift = liftFor(exercise);
  return (
    <div className="filming-guide">
      {exercise ? (
        <>
          <p><strong>Side view</strong> shows {lift?.side ?? "bar path"}. <strong>Corner view</strong> shows {lift?.corner ?? "both sides of your body and how you're positioned"}.</p>
          <p>Phone {lift ? lift.height.replace(/^(?!level)/u, "at ") : "level with the middle of the movement"}, about 3 to 5 metres away, propped up and still. {lift?.also ?? "Keep your whole body in the picture."}</p>
        </>
      ) : null}
      <details>
        <summary>How to film your lifts</summary>
        <h4>Where to put the phone</h4>
        <WhereToStand />
        <ul>
          <li><strong>Side view: for bar path.</strong> Straight out from the end of the bar. The Bar path line and joint angles only read true from here. The plates can hide your hips, so it isn't the best view for depth.</li>
          <li><strong>Corner view: for depth and position.</strong> Halfway between the side and the front. Your hips, knees and feet show clear of the plates, so it's the best view for judging squat depth.</li>
          <li><strong>Film a set from each if you can.</strong> If you only film one, pick the view for what you want checked, or ask your coach.</li>
          <li><strong>3 to 5 metres back.</strong> Too close bends the picture. If you can't get that far, go as far as you can. Don't use the 0.5x lens.</li>
          <li><strong>Upright and level</strong>, on a tripod, bench or box. Don't lean it on the floor pointing up, because that changes how deep a squat looks.</li>
        </ul>
        <h4>Lift by lift</h4>
        <dl>
          {LIFTS.map((one) => (
            <div key={one.id} className={one === lift ? "current" : undefined}>
              <dt>{one.name}</dt>
              <dd>{one.height.charAt(0).toUpperCase() + one.height.slice(1)}. {one.also} {one.id === "bench" ? "It has its own views, below." : `Corner view shows ${one.corner}.`}</dd>
            </div>
          ))}
          <div>
            <dt>Anything else</dt>
            <dd>Level with the middle of the movement, with your whole body in the picture.</dd>
          </div>
        </dl>
        <h4>Bench press views</h4>
        <BenchFromAbove />
        <ul>
          <li><strong>Side view: for bar path.</strong> Straight out from the end of the bar. Also shows where the bar touches, the pause, your arch, and your feet and hips. Set the phone where the rack post doesn't cover the end of the bar.</li>
          <li><strong>Corner view: for elbows and wrists.</strong> Halfway between the side and your feet. Shows how far your elbows go out, and your grip.</li>
          <li><strong>Foot end: for an even press.</strong> Straight on, past your feet. Shows whether the bar stays level and both arms lock out together. Raise the phone until your knees don't hide the bar.</li>
        </ul>
        <h4>What to check</h4>
        <ul>
          <li>Side view: the end of the bar shows for the whole set, with no rack post or person in front of it.</li>
          <li>Corner view: your hips, knees and feet show at the bottom of the rep. On bench, your elbows and hands show.</li>
          <li>The light is behind the phone, not behind you.</li>
          <li>Your top and shorts stand out from each other and aren't too baggy, so your hips and knees show.</li>
          <li>Film one rep and watch it back before the set that counts.</li>
        </ul>
        <h4>Recording</h4>
        <ul>
          <li>Film one set. Start before the first rep and stop after the last.</li>
          <li>Use 1080p at 30 or 60 frames a second, not 4K. Clips over 50 MB can't be sent.</li>
          <li>Use normal speed, not slow motion. Your coach can slow it down.</li>
          <li>Keep the phone clear of the plates, your spotter and walkways.</li>
          <li>Check your gym allows filming, and keep other people out of the picture.</li>
        </ul>
      </details>
    </div>
  );
}
