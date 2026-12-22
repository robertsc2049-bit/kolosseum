import React from "react";

// How to film a lift so a coach can judge it, and so the lines and bar path
// in the form video viewer work. The heights put the camera level with the
// middle of the bar's travel, where the picture is distorted least.
type Lift = Readonly<{ id: string; name: string; is: RegExp; height: string; also: string }>;

// First match wins: a squat clean is filmed as a clean.
const LIFTS: readonly Lift[] = [
  { id: "deadlift", name: "Deadlift", is: /deadlift|\b(block|rack) pull/iu, height: "just above knee height", also: "Keep the floor and the plates in the picture, so the start of the pull shows." },
  { id: "olympic", name: "Snatch and clean", is: /\b(snatch|clean)/iu, height: "waist height", also: "Leave room above for the bar at arm's length, and stand further back if you need to." },
  { id: "overhead", name: "Overhead press and jerk", is: /\b(overhead press|push press|military press|shoulder press|strict press|log press|axle bar press|circus dumbbell press|viking press|jerk)/iu, height: "level with your head", also: "Leave room above for the bar at arm's length." },
  { id: "bench", name: "Bench press", is: /\b((bench|floor|pin|spoto) press|(incline|decline)( dumbbell)? press)/iu, height: "level with the bar halfway up", also: "Turn the phone on its side. Keep your feet, your shoulders and the bar in the picture." },
  { id: "squat", name: "Squat", is: /squat/iu, height: "hip height", also: "Keep your feet and the bar in the picture from standing to the bottom." }
];

export function liftFor(exercise: string): Lift | null {
  return LIFTS.find((lift) => lift.is.test(exercise)) ?? null;
}

// From above: where the lifter, the bar and the two camera spots are.
function WhereToStand() {
  return (
    <svg className="filming-guide-plan" viewBox="0 0 320 190" role="img" aria-label="Seen from above: the best camera spot is straight out from the end of the bar. The second is halfway between the side and the front.">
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
      <text x="254" y="60"><tspan className="strong">Side</tspan><tspan x="254" dy="20">Best</tspan></text>
      <rect className="phone" x="196" y="140" width="12" height="24" rx="3" transform="rotate(40 202 152)" />
      <text x="222" y="152"><tspan className="strong">Corner</tspan><tspan x="222" dy="20">Second</tspan></text>
    </svg>
  );
}

export function FilmingGuide({ exercise = "" }: { exercise?: string }) {
  const lift = liftFor(exercise);
  return (
    <div className="filming-guide">
      {exercise ? (
        <p>
          <strong>Film from the side.</strong> Phone {lift ? lift.height.replace(/^(?!level)/u, "at ") : "level with the middle of the movement"}, about 3 to 5 metres away, propped up and still. {lift?.also ?? "Keep your whole body in the picture."}
        </p>
      ) : null}
      <details>
        <summary>How to film your lifts</summary>
        <h4>Where to put the phone</h4>
        <WhereToStand />
        <ul>
          <li><strong>From the side</strong>, straight out from the end of the bar. This is the view for bar path, depth and joint angles.</li>
          <li><strong>From the corner</strong>, halfway between the side and the front, if the plates hide your hips or your coach wants to see your knees and feet. Bar path and angles don't read true from here.</li>
          <li><strong>3 to 5 metres back.</strong> Too close bends the picture. If you can't get that far, go as far as you can. Don't use the 0.5x lens.</li>
          <li><strong>Upright and level</strong>, on a tripod, bench or box. Don't lean it on the floor pointing up, because that changes how deep a squat looks.</li>
        </ul>
        <h4>How high</h4>
        <dl>
          {LIFTS.map((one) => (
            <div key={one.id} className={one === lift ? "current" : undefined}>
              <dt>{one.name}</dt>
              <dd>{one.height.charAt(0).toUpperCase() + one.height.slice(1)}. {one.also}</dd>
            </div>
          ))}
          <div>
            <dt>Anything else</dt>
            <dd>Level with the middle of the movement, with your whole body in the picture.</dd>
          </div>
        </dl>
        <h4>What to check</h4>
        <ul>
          <li>The end of the bar nearest the phone shows for the whole set, with no rack post or person in front of it.</li>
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
