import React from "react";

// How to film a lift so a coach can judge it, and so the lines and bar path
// in the form video viewer work.
//
// Squat, bench and deadlift follow what powerlifting referees look for. The
// IPF rulebook (2026: squat 4.1, bench 4.2, deadlift 4.3) says what counts,
// and lets referees pick their own best spot within 4 m (7.5). The spots come
// from the APF's judging review (rev 0, 2009): squat depth with the eyes level
// with the top of the knee; bench side judges 45 degrees from the foot end;
// deadlift side judges about 15 degrees forward of square. A level camera at
// knee height shows whether the hip is below the knee from the side or the
// corner alike, which is why depth is filmed low. Bar path heights are the
// middle of the bar's travel, where the picture is distorted least.
//
// The other judged lifts:
// - Snatch, clean, jerk: IWF rules (2024). All three referees sit in front, the
//   side ones 3-4 m either side of the centre (3.1.2.2). Press-out and bending
//   the elbows 2.5.1.4-5, elbows on the knees in the clean 2.5.3.2, uneven
//   arms and feet in line 2.6.
// - Strongman presses: Arnold Master's (2025) and Official Strongman's English
//   Open qualifier. Hips, knees, elbows locked, feet in line, head through.
// - Pull-up: World Pull-Up Organization (v1.9, 2022) 5.3.4 films the chin and
//   the bar from the side; the chin passes the bar and the arms lock out below.
// - Dip and muscle-up: FinalRep (2025). Dip: back of the shoulder below the top
//   of the elbow. Muscle-up: straight arms, no kick, elbows over together.
// - Wall ball and lunge: HYROX singles (25/26). Hips below knees; back knee
//   touches, then stand tall.
// None of these but the pull-up says where to film from, so the views are a
// coach's call: the corner for most lifts, as bars and plates cover the lifter
// from the side and the front hides lockouts (an RDL's hips, say). The side is
// for bar path, and the front only for an even bar, knees and feet.
type View = Readonly<{ name: string; where: string; shows: string }>;
type Lift = Readonly<{ id: string; name: string; is: RegExp; views: readonly View[]; also: string }>;

// First match wins: a squat clean is filmed as a clean.
const LIFTS: readonly Lift[] = [
  {
    id: "squat", name: "Squat", is: /^(?!.*\b(snatch|clean|split)\b).*squat/iu, also: "Keep your feet and the bar in the picture from standing to the bottom.",
    views: [
      { name: "Depth", where: "Corner view, phone level with the top of your knee at the bottom of the squat", shows: "Shows whether the top of your thigh at the hip goes below the top of your knee. Higher than your knee, the phone looks down on you and the plates can hide your hip." },
      { name: "Bar path", where: "Side view, phone at hip height", shows: "Shows the line the bar takes." },
      { name: "Knees and feet", where: "Front view, phone at hip height", shows: "Shows your knees, whether your feet move, and whether the bar stays level." }
    ]
  },
  {
    id: "bench", name: "Bench press", is: /\b((bench|floor|pin|spoto) press|(incline|decline)( dumbbell)? press)/iu, also: "Turn the phone on its side.",
    views: [
      { name: "Bar touch and lockout", where: "Corner view from the foot end, phone level with your chest", shows: "Shows the bar touching your chest, how low your elbows go, both arms locking out, and your hips and feet staying down." },
      { name: "Bar path", where: "Side view, phone level with the bar halfway up", shows: "Shows the line the bar takes, and nothing else. Set the phone where the rack post doesn't cover the end of the bar." },
      { name: "Even press", where: "Head end, phone just above the bar at lockout", shows: "Shows whether the bar stays level and both arms finish together. If a spotter is standing there, film from the foot end." }
    ]
  },
  {
    id: "deadlift", name: "Deadlift", is: /deadlift|\b(block|rack) pull/iu, also: "Keep the floor, the plates and your head in the picture.",
    views: [
      { name: "Lockout", where: "Corner view, phone at waist height", shows: "Shows your hips and knees locked and shoulders back at the top, and whether the bar dips or rests on your thighs on the way up. The same goes for an RDL." },
      { name: "Bar path", where: "Side view, phone just above knee height", shows: "Shows the line the bar takes." },
      { name: "Grip and feet", where: "Front view, phone at waist height", shows: "Shows your grip, your feet, and whether the bar comes up level. It hides the lockout." }
    ]
  },
  {
    id: "olympic", name: "Snatch, clean and jerk", is: /\b(snatch|clean|jerk)/iu, also: "Leave room above for the bar at arm's length, and stand further back if you need to.",
    views: [
      { name: "Catch and lockout", where: "Corner view, phone at waist height", shows: "Shows your arms locking out, any press-out or bent elbows as you stand up, and whether your elbows touch your knees or thighs in the clean." },
      { name: "Bar path", where: "Side view, phone at waist height", shows: "Shows the line the bar takes." },
      { name: "Even arms and feet", where: "Front view, phone at waist height", shows: "Shows whether both arms finish together and your feet finish in line." }
    ]
  },
  {
    id: "overhead", name: "Overhead, log and axle press", is: /\b(overhead press|push press|military press|shoulder press|strict press|log press|axle bar press|circus dumbbell press|viking press)/iu, also: "Leave room above for the bar at arm's length.",
    views: [
      { name: "Lockout", where: "Corner view, phone level with your chest", shows: "Shows your elbows, hips and knees locked, and your head coming through at the top." },
      { name: "Bar path", where: "Side view, phone level with your head", shows: "Shows the line the bar takes." },
      { name: "Even press", where: "Front view, phone level with your chest", shows: "Shows whether the bar stays level and your feet are in line." }
    ]
  },
  {
    id: "muscleup", name: "Muscle-up", is: /muscle[- ]up/iu, also: "Keep your whole body in the picture, from hanging to the top.",
    views: [
      { name: "Swing and lockout", where: "Corner view, phone level with your chest when you hang", shows: "Shows how much you swing or kick to get over, and your arms straight at the bottom and the top." },
      { name: "Elbows", where: "Front view, phone level with the bar or rings", shows: "Shows whether both elbows go over together." }
    ]
  },
  {
    id: "pullup", name: "Pull-up and chin-up", is: /\b(pull|chin)[- ]up/iu, also: "Keep your whole body in the picture when you hang.",
    views: [
      { name: "Chin over the bar", where: "Side view, phone level with the bar", shows: "Shows whether your chin goes over and past the bar. From below, it looks higher or lower than it is." },
      { name: "Straight arms", where: "Corner view, phone level with your chest when you hang", shows: "Shows your elbows straight before each rep, and any kick from your legs." }
    ]
  },
  {
    id: "dip", name: "Dip", is: /^(?!.*\b(bench|machine)\b).*\bdip\b/iu, also: "Keep your head, elbows and hips in the picture.",
    views: [
      { name: "Depth and lockout", where: "Corner view, phone level with your elbow at the bottom", shows: "Shows whether the back of your shoulder goes below the top of your elbow, and your arms straight at the top. Make sure the uprights don't cover your shoulder or elbow." }
    ]
  },
  {
    id: "lunge", name: "Lunge and split squat", is: /^(?!.*\b(lateral|curtsy|stretch)\b).*(\blunge|split squat)/iu, also: "For walking lunges, film a stretch of two or three steps as you pass the phone.",
    views: [
      { name: "Back knee", where: "Corner view, phone low and level, at shin height", shows: "Shows how low your back knee goes and whether it touches the floor, and whether you stand up fully. Film from the side your back leg is on." },
      { name: "Front knee", where: "Front view, phone at hip height", shows: "Shows the line of your front knee over your foot, and your hips staying level." }
    ]
  },
  {
    id: "wallball", name: "Wall ball and thruster", is: /wall ball|thruster/iu, also: "Keep your feet in the picture. If the wall is in the way, film from the corner behind you.",
    views: [
      { name: "Depth", where: "Corner view, phone level with the top of your knee at the bottom", shows: "Shows whether your hips go lower than your knees." },
      { name: "Finish", where: "Corner view, phone at chest height, further back", shows: "Shows you standing up fully, and the ball hitting the target or the bar locked out overhead." }
    ]
  }
];

const SOURCES = [
  ["Powerlifting: IPF Technical Rulebook, 2026", "https://www.powerlifting.sport/rules/codes/info/technical-rules"],
  ["Powerlifting: American Powerlifting Federation judging review, 2009", "https://worldpowerliftingcongress.com/wp-content/uploads/2020/01/Judging_-_Rules_Review_on_Day_of_Competition.pdf"],
  ["Weightlifting: IWF Technical and Competition Rules, 2024", "https://pzpc.pl/download/file/7080"],
  ["Strongman: Official Strongman, The English Open online qualifier, 2026", "https://officialstrongman.com/english-open-online-qualifier"],
  ["Pull-ups: World Pull-Up Organization rules, 2022", "https://worldpullup.org/wp/wp-content/uploads/World_Pull-Up_Organization_Technical_and_Competition_Rules.pdf"],
  ["Dips and muscle-ups: FinalRep rulebook, 2025", "https://files.supersite.aruba.it/media/34071_61cc1b4890859f79cbbe5248b5cf032f517a0b08.pdf"],
  ["Wall balls and lunges: HYROX singles rulebook, 2025/26", "https://hyrox.co.in/wp-content/uploads/2026/03/HYROX_RulebookSingles_EN.pdf"]
] as const;

export function liftFor(exercise: string): Lift | null {
  return LIFTS.find((lift) => lift.is.test(exercise)) ?? null;
}

// From above: where the lifter, the bar and the two camera spots are.
function WhereToStand() {
  return (
    <svg className="filming-guide-plan" viewBox="0 0 330 230" role="img" aria-label="Seen from above. Side view: straight out from the end of the bar, for bar path. Corner view: halfway between the side and the front, for most lifts. Front view: straight in front of you.">
      <g className="sight">
        <path d="M232 62H140" />
        <path d="M196 146 118 80" />
        <path d="M78 190v-62" />
      </g>
      <g className="bar">
        <path d="M22 62h112" />
        <path className="plate" d="M36 42v40M120 42v40" />
      </g>
      <circle className="lifter" cx="78" cy="62" r="13" />
      <path className="facing" d="M78 82v18m-6-7 6 7 6-7" />
      <text x="78" y="120" textAnchor="middle">Facing this way</text>
      <rect className="phone" x="234" y="50" width="12" height="24" rx="3" />
      <text x="254" y="60"><tspan className="strong">Side</tspan><tspan x="254" dy="20">Bar path</tspan></text>
      <rect className="phone best" x="196" y="140" width="12" height="24" rx="3" transform="rotate(40 202 152)" />
      <text x="222" y="152"><tspan className="strong">Corner</tspan><tspan x="222" dy="20">Most lifts</tspan></text>
      <rect className="phone" x="66" y="196" width="24" height="12" rx="3" />
      <text x="100" y="207"><tspan className="strong">Front</tspan></text>
    </svg>
  );
}

// The bench from above: lying down, "the front" is the foot end.
function BenchFromAbove() {
  return (
    <svg className="filming-guide-plan" viewBox="0 0 330 230" role="img" aria-label="A bench press seen from above. Corner view: halfway between the side and your feet, for the bar touch and lockout. Side view: straight out from the end of the bar, for bar path. Head end: behind your head, for an even press.">
      <g className="sight">
        <path d="M218 102H140" />
        <path d="M184 186 118 120" />
        <path d="M78 30v26" />
      </g>
      <rect className="phone" x="62" y="62" width="32" height="96" rx="4" />
      <circle className="lifter" cx="78" cy="78" r="11" />
      <path className="body" d="M78 100v50M78 150 58 186M78 150l20 36" />
      <g className="bar">
        <path d="M22 102h112" />
        <path className="plate" d="M36 82v40M120 82v40" />
      </g>
      <rect className="phone" x="66" y="12" width="24" height="12" rx="3" />
      <text x="100" y="18"><tspan className="strong">Head end</tspan><tspan x="100" dy="20">Even press</tspan></text>
      <rect className="phone" x="222" y="90" width="12" height="24" rx="3" />
      <text x="242" y="100"><tspan className="strong">Side</tspan><tspan x="242" dy="20">Bar path</tspan></text>
      <rect className="phone best" x="184" y="180" width="12" height="24" rx="3" transform="rotate(45 190 192)" />
      <text x="212" y="192"><tspan className="strong">Corner</tspan><tspan x="212" dy="20">Bar touch</tspan></text>
    </svg>
  );
}

function Views({ lift }: { lift: Lift }) {
  return <ul>{lift.views.map((view) => <li key={view.name}><strong>{view.name}:</strong> {view.where.charAt(0).toLowerCase() + view.where.slice(1)}. {view.shows}</li>)}</ul>;
}

export function FilmingGuide({ exercise = "" }: { exercise?: string }) {
  const lift = liftFor(exercise);
  return (
    <div className="filming-guide">
      {exercise ? (
        <div className="filming-guide-lead">
          {lift ? <ul>{lift.views.map((view) => <li key={view.name}><strong>{view.name}:</strong> {view.where.charAt(0).toLowerCase() + view.where.slice(1)}.</li>)}</ul> : <p>Corner view, phone level with the middle of the movement. Side view only for bar path.</p>}
          <p>Stand it 3 to 5 metres away, propped up, level and still. {lift?.also ?? "Keep your whole body in the picture."}</p>
        </div>
      ) : null}
      <details>
        <summary>How to film your lifts</summary>
        <h4>Where to put the phone</h4>
        <WhereToStand />
        <ul>
          <li><strong>Corner view:</strong> halfway between the side and the front. It's the best view for most lifts: your body shows clear of the bar and plates, and you can see lockouts.</li>
          <li><strong>Side view:</strong> straight out from the end of the bar. It's for bar path: the Bar path line and joint angles only read true from here. Bars and plates can cover your body.</li>
          <li><strong>Front view:</strong> straight in front of you. It shows an even bar, knees and feet, but hides lockouts.</li>
          <li><strong>Each view shows different things.</strong> Pick the one for what you want checked, or film a set from each.</li>
          <li><strong>3 to 5 metres back.</strong> Too close bends the picture. If you can't get that far, go as far as you can. Don't use the 0.5x lens.</li>
          <li><strong>Upright and level</strong>, on a tripod, bench or box. Don't lean it on the floor pointing up, because that changes how deep a squat looks. When it needs to be low, keep it level.</li>
        </ul>
        <h4>Lift by lift</h4>
        <p>Based on what competition judges look for. A video can't tell you for certain that a rep would count.</p>
        {LIFTS.map((one) => (
          <details key={one.id} className={one === lift ? "current" : undefined} open={one === lift}>
            <summary>{one.name}</summary>
            {one.id === "bench" ? <BenchFromAbove /> : null}
            <Views lift={one} />
            <p>{one.also}</p>
          </details>
        ))}
        <p><strong>Anything else:</strong> corner view, level with the middle of the movement, with your whole body in the picture.</p>
        <h4>What to check</h4>
        <ul>
          <li>Bar path: the end of the bar shows for the whole set, with no rack post or person in front of it.</li>
          <li>Squat depth: your hip and the top of your knee both show at the bottom.</li>
          <li>Bench press: your chest, the bar and both elbows show when the bar touches.</li>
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
        <details>
          <summary>Rules this is based on</summary>
          <ul>
            {SOURCES.map(([label, url]) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{label}</a></li>)}
          </ul>
        </details>
      </details>
    </div>
  );
}
