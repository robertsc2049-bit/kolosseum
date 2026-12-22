import React, { useCallback, useEffect, useRef, useState } from "react";

import { type BarPoint, type Rep, followBar, repAt, repsOf, runsOf, thinned } from "../utils/barPath";
import { ANGLES, ANGLE_NAMES, type AngleName, type Joint, JOINTS, LINES, type MarkedFrame, type Points, type SideVotes, angleOf, clock, missingJoints, smoothed } from "../utils/poseAngles";
import { type PoseTracker, loadPoseTracker } from "../utils/poseTracker";

// A form video with slow motion and frame stepping. For a coach (canMark) it
// can also draw a line figure on the lifter with joint angles, let them move a
// point that's off, follow the bar from one tap and show its path a rep at a
// time, and mark a moment to send with their feedback. An athlete
// sees a marked moment as the coach left it.
const FRAME = 1 / 30;
const SPEEDS = [0.25, 0.5, 1];
const REACH_PX = 28;
const LINE_COLOUR = "#9AD600";
const BAR_COLOUR = "#FFB020";
const ANGLE_LABEL: Record<AngleName, string> = { knee: "Knee", hip: "Hip", elbow: "Elbow" };

type Bar = "off" | "tap" | "working" | "on";
type Lines = "off" | "loading" | "on" | "failed";
type Props = {
  src: string;
  poster?: string;
  label: string;
  canMark?: boolean;
  onMark?: (frame: MarkedFrame) => void;
  // A saved moment to show; a new object shows it again.
  show?: { frame: MarkedFrame } | null;
};

const frameNumber = (video: HTMLVideoElement) => Math.round(video.currentTime / FRAME);

export function FormVideoViewer({ src, poster, label, canMark = false, onMark, show = null }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const trackerRef = useRef<PoseTracker | null>(null);
  const points = useRef<Points>({});
  const votes = useRef<SideVotes>([0, 0]);
  const corrected = useRef(new Map<number, Points>());
  const dragging = useRef<Joint | null>(null);
  const shownRef = useRef<MarkedFrame | null>(null);
  const path = useRef<BarPoint[]>([]);
  const reps = useRef<Rep[]>([]);
  const following = useRef(0); // which follow is under way; a new number stops it

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [position, setPosition] = useState({ at: 0, of: 0 });
  const [lines, setLines] = useState<Lines>("off");
  const [angles, setAngles] = useState<AngleName[]>(["knee", "hip"]);
  const [hint, setHint] = useState("");
  const [bar, setBar] = useState<Bar>("off");
  const [barDone, setBarDone] = useState(0);
  const [barNote, setBarNote] = useState("");
  const [rep, setRep] = useState(0);
  const [broken, setBroken] = useState(false);
  const linesRef = useRef(lines);
  const anglesRef = useRef(angles);
  const barRef = useRef(bar);
  barRef.current = bar;
  linesRef.current = lines;
  anglesRef.current = angles;

  // Where the picture sits inside the player (it keeps its shape, with bars).
  const picture = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight || !video.clientWidth) return null;
    const scale = Math.min(video.clientWidth / video.videoWidth, video.clientHeight / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    return { left: (video.clientWidth - width) / 2, top: (video.clientHeight - height) / 2, width, height, aspect: video.videoWidth / video.videoHeight };
  }, []);

  const draw = useCallback(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const saved = shownRef.current;
    const figure = saved !== null || linesRef.current === "on" || linesRef.current === "failed";
    const active = figure || barRef.current === "on";
    const shownAngles = saved ? saved.angles : anglesRef.current;
    const area = picture();
    const ratio = window.devicePixelRatio || 1;
    canvas.width = Math.round(video.clientWidth * ratio);
    canvas.height = Math.round(video.clientHeight * ratio);
    const g = active && area ? canvas.getContext("2d") : null; // sizing it cleared it
    if (!g || !area) return setHint("");
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const current = repAt(path.current, reps.current, video.currentTime);
    if (!saved && barRef.current === "on") setRep(current);
    const only = reps.current[current];
    const barPath = saved ? saved.bar ?? [] : barRef.current !== "on" ? [] : only ? path.current.slice(only.from, only.to + 1) : path.current;
    if (barPath[0]) {
      const spot = (p: { x: number; y: number }) => [area.left + p.x * area.width, area.top + p.y * area.height] as const;
      const [startX] = spot(barPath[0]);
      g.lineJoin = g.lineCap = "round";
      // Straight up and down from where the rep started.
      g.setLineDash([5, 7]);
      g.lineWidth = 1.5;
      g.strokeStyle = "rgb(255 255 255 / .65)";
      g.beginPath();
      g.moveTo(startX, area.top);
      g.lineTo(startX, area.top + area.height);
      g.stroke();
      g.setLineDash([]);
      const past = barPath.filter((p) => p.t <= video.currentTime + 0.02);
      const trace = (points: BarPoint[], width: number, colour: string) => {
        g.lineWidth = width;
        g.strokeStyle = colour;
        g.beginPath();
        for (const run of runsOf(points)) run.forEach((p, i) => { if (i) g.lineTo(...spot(p)); else g.moveTo(...spot(p)); });
        g.stroke();
      };
      // The whole rep faintly, and the part done so far over it.
      trace(barPath, 3, "rgb(255 176 32 / .45)");
      trace(past, 7, "rgb(0 0 0 / .55)");
      trace(past, 3.5, BAR_COLOUR);
      const now = past[past.length - 1];
      if (now && video.currentTime - now.t < 0.1) {
        g.beginPath();
        g.arc(...spot(now), 7, 0, Math.PI * 2);
        g.fillStyle = BAR_COLOUR;
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = "#10150A";
        g.stroke();
      }
    }
    if (!figure) return setHint("");
    const place = (joint: Joint) => {
      const p = points.current[joint];
      return p ? { x: area.left + p.x * area.width, y: area.top + p.y * area.height } : null;
    };
    g.lineCap = "round";
    // Dark under light, so the lines show on any background.
    for (const [width, colour] of [[7, "rgb(0 0 0 / .55)"], [3.5, LINE_COLOUR]] as const) {
      g.lineWidth = width;
      g.strokeStyle = colour;
      g.beginPath();
      for (const [from, to] of LINES) {
        const a = place(from);
        const b = place(to);
        if (a && b) { g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); }
      }
      g.stroke();
    }
    for (const joint of JOINTS) {
      const p = place(joint);
      if (!p) continue;
      g.beginPath();
      g.arc(p.x, p.y, video.paused ? 7 : 4.5, 0, Math.PI * 2);
      g.fillStyle = "#fff";
      g.fill();
      g.lineWidth = 2;
      g.strokeStyle = "#10150A";
      g.stroke();
    }
    g.font = "700 20px Rajdhani, sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const name of shownAngles) {
      const degrees = angleOf(points.current, name, area.aspect);
      const [a, b, c] = ANGLES[name].map(place);
      if (degrees === null || !a || !b || !c) continue;
      // On the outside of the joint, clear of the limbs.
      const toward = (p: { x: number; y: number }) => { const far = Math.hypot(p.x - b.x, p.y - b.y) || 1; return { x: (p.x - b.x) / far, y: (p.y - b.y) / far }; };
      const u = toward(a);
      const w = toward(c);
      let away = { x: -(u.x + w.x), y: -(u.y + w.y) };
      let length = Math.hypot(away.x, away.y);
      if (length < 0.15) { away = { x: -u.y, y: u.x }; length = 1; }
      const text = `${Math.round(degrees)}°`;
      const wide = g.measureText(text).width + 16;
      const x = Math.max(wide / 2 + 4, Math.min(video.clientWidth - wide / 2 - 4, b.x + away.x / length * 40));
      const y = Math.max(18, Math.min(video.clientHeight - 18, b.y + away.y / length * 32));
      g.fillStyle = "rgb(16 20 24 / .86)";
      g.beginPath();
      g.roundRect(x - wide / 2, y - 14, wide, 28, 8);
      g.fill();
      g.fillStyle = "#fff";
      g.fillText(text, x, y + 1);
    }
    if (saved || !video.paused) return setHint("");
    const missing = missingJoints(points.current, shownAngles);
    setHint(missing[0] ? `Tap the ${missing[0]} to place it` : "");
  }, [picture]);

  // What belongs on the frame now showing.
  const read = useCallback(() => {
    const video = videoRef.current;
    if (!video || barRef.current === "working") return;
    const saved = shownRef.current;
    if (saved) points.current = saved.points;
    else if (linesRef.current === "on" || linesRef.current === "failed") {
      const own = corrected.current.get(frameNumber(video));
      const tracker = trackerRef.current;
      if (own) points.current = own;
      else if (!tracker || !video.videoWidth || video.readyState < 2) points.current = {};
      else {
        let found: Points = {};
        try { found = tracker.find(video, votes.current); } catch { found = {}; }
        points.current = video.paused ? found : smoothed(points.current, found);
      }
    }
    draw();
  }, [draw]);

  const place = useCallback(() => {
    const video = videoRef.current;
    if (video && barRef.current !== "working") setPosition({ at: video.currentTime, of: Number.isFinite(video.duration) ? video.duration : 0 });
  }, []);

  // Follow the video while it plays.
  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video || bar === "working") return undefined;
    const perFrame = typeof video.requestVideoFrameCallback === "function";
    let handle = 0;
    const next = () => { handle = perFrame ? video.requestVideoFrameCallback(step) : requestAnimationFrame(step); };
    const step = () => { read(); place(); next(); };
    next();
    return () => { if (perFrame) video.cancelVideoFrameCallback(handle); else cancelAnimationFrame(handle); };
  }, [playing, bar, read, place]);

  useEffect(() => { read(); }, [lines, angles, bar, read]);
  useEffect(() => () => { following.current++; }, []);
  useEffect(() => {
    window.addEventListener("resize", draw);
    return () => window.removeEventListener("resize", draw);
  }, [draw]);
  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed]);

  const goTo = useCallback((seconds: number) => {
    const video = videoRef.current;
    if (!video) return;
    video.pause();
    const end = Number.isFinite(video.duration) ? video.duration : seconds;
    video.currentTime = Math.max(0, Math.min(end, seconds));
  }, []);

  useEffect(() => {
    const video = videoRef.current;
    if (!show || !video) return undefined;
    const open = () => { following.current++; if (barRef.current === "working") { barRef.current = "off"; setBar("off"); } shownRef.current = show.frame; goTo(show.frame.time_seconds); read(); place(); };
    if (video.readyState >= 1) { open(); return undefined; }
    video.addEventListener("loadedmetadata", open, { once: true });
    video.load();
    return () => video.removeEventListener("loadedmetadata", open);
  }, [show, goTo, read, place]);

  // Moving on from a saved moment takes its figure away.
  function leaveSaved() {
    if (!shownRef.current) return;
    shownRef.current = null;
    points.current = {};
    draw();
  }
  async function togglePlay() {
    const video = videoRef.current;
    if (!video) return;
    if (!video.paused) return video.pause();
    leaveSaved();
    video.playbackRate = speed;
    await video.play().catch(() => undefined);
  }
  function step(frames: number) {
    const video = videoRef.current;
    if (!video) return;
    leaveSaved();
    // Just inside the frame, so rounding never lands on the one before.
    goTo((frameNumber(video) + frames) * FRAME + 0.001);
  }
  async function toggleLines() {
    if (lines === "loading") return;
    if (lines === "on" || lines === "failed") return setLines("off");
    leaveSaved();
    setLines("loading");
    try {
      trackerRef.current = await loadPoseTracker();
      setLines("on");
    }
    catch {
      setLines("failed");
    }
  }

  function toggleBar() {
    following.current++;
    setBarNote("");
    if (bar !== "off") {
      if (bar === "working") finishFollowing("off");
      return setBar("off");
    }
    leaveSaved();
    videoRef.current?.pause();
    goTo(0);
    setBar("tap");
  }
  // Following plays the video silently at its own speed; put that back.
  function finishFollowing(next: Bar) {
    const video = videoRef.current;
    barRef.current = next;
    setBar(next);
    if (!video) return;
    video.pause();
    video.muted = speed < 1;
    video.playbackRate = speed;
  }
  async function followFrom(tap: { x: number; y: number }) {
    const video = videoRef.current;
    if (!video) return;
    const mine = ++following.current;
    const stopped = () => mine !== following.current;
    const start = video.currentTime;
    barRef.current = "working";
    setBarNote("");
    setBarDone(0);
    setBar("working");
    const found = await followBar(video, tap, { stopped, onProgress: (share) => setBarDone(Math.min(90, Math.floor(share * 10) * 10)) }).catch(() => ({ path: [], complete: false }));
    if (stopped() || !found) return;
    const followed = found.path.length >= 5;
    path.current = found.path;
    reps.current = repsOf(found.path);
    finishFollowing(followed ? "on" : "tap");
    setBarNote(!followed ? "The bar couldn't be followed from there. Go to where its end is clear and tap it again."
      : found.complete ? ""
      : "The bar went out of sight, so part of the line is missing.");
    goTo(start);
  }

  const working = bar === "working";
  const editable = canMark && (lines === "on" || lines === "failed");
  function pointAt(event: React.PointerEvent) {
    const area = picture();
    const box = canvasRef.current?.getBoundingClientRect();
    if (!area || !box) return null;
    return { x: (event.clientX - box.left - area.left) / area.width, y: (event.clientY - box.top - area.top) / area.height, area };
  }
  function movePoint(event: React.PointerEvent) {
    const video = videoRef.current;
    const at = pointAt(event);
    if (!dragging.current || !at || !video) return;
    const keep = (value: number) => Math.max(0, Math.min(1, value));
    points.current = { ...points.current, [dragging.current]: { x: keep(at.x), y: keep(at.y) } };
    corrected.current.set(frameNumber(video), points.current);
    draw();
  }
  function takePoint(event: React.PointerEvent) {
    const video = videoRef.current;
    if (!video) return;
    if (working) return;
    if (bar === "tap" && video.paused) {
      const tap = pointAt(event);
      if (tap && tap.x >= 0 && tap.x <= 1 && tap.y >= 0 && tap.y <= 1) void followFrom(tap);
      return;
    }
    if (!editable || !video.paused) return void togglePlay();
    const at = pointAt(event);
    if (!at) return;
    shownRef.current = null; // moving a saved moment's points carries on from them
    const near = JOINTS.flatMap((joint) => {
      const p = points.current[joint];
      const far = p ? Math.hypot((p.x - at.x) * at.area.width, (p.y - at.y) * at.area.height) : Infinity;
      return far < REACH_PX ? [{ joint, far }] : [];
    }).sort((a, b) => a.far - b.far)[0]?.joint;
    dragging.current = near ?? missingJoints(points.current, angles)[0] ?? null;
    if (!dragging.current) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* the pointer has already gone */ }
    movePoint(event);
  }
  function mark() {
    const video = videoRef.current;
    const area = picture();
    if (!video || !onMark) return;
    video.pause();
    const drawn = lines === "on" || lines === "failed" ? points.current : {};
    const only = reps.current[repAt(path.current, reps.current, video.currentTime)];
    const line = bar === "on" ? thinned(only ? path.current.slice(only.from, only.to + 1) : path.current) : [];
    onMark({
      time_seconds: Math.round(video.currentTime * 1000) / 1000,
      points: { ...drawn },
      angles: angles.filter((name) => angleOf(drawn, name, area?.aspect ?? 1) !== null),
      ...(line.length > 1 ? { bar: line } : {})
    });
  }

  if (broken) {
    // The browser's own player says more about what's wrong, and offers what it can.
    return <video className="message-attachment-video" controls preload="metadata" poster={poster} src={src} aria-label={label} />;
  }

  const message = lines === "loading" ? "Getting the lines ready…"
    : working ? `Following the bar… ${barDone}%`
    : bar === "tap" && !playing ? "Tap the end of the bar"
    : hint;
  return (
    <div className="form-video" role="group" aria-label={label}>
      <div className="form-video-stage">
        <video
          ref={videoRef}
          src={src}
          poster={poster}
          playsInline
          muted={speed < 1}
          preload="metadata"
          onPlay={() => { leaveSaved(); setPlaying(true); }}
          onPause={() => { setPlaying(false); read(); }}
          onSeeked={() => { place(); if (videoRef.current?.paused) read(); }}
          onLoadedMetadata={place}
          onLoadedData={read}
          onError={() => setBroken(true)}
        />
        <canvas
          ref={canvasRef}
          className={(editable || bar === "tap") && !playing ? "editing" : undefined}
          aria-hidden="true"
          onPointerDown={takePoint}
          onPointerMove={movePoint}
          onPointerUp={() => { dragging.current = null; }}
          onPointerCancel={() => { dragging.current = null; }}
        />
        <p className="form-video-hint" role="status">{message}</p>
      </div>
      <input
        type="range"
        min={0}
        max={position.of || 1}
        step={0.01}
        value={Math.min(position.at, position.of || 1)}
        disabled={working}
        aria-label="Position in video"
        aria-valuetext={clock(position.at)}
        onChange={(event) => { leaveSaved(); goTo(Number(event.target.value)); }}
      />
      <div className="form-video-row form-video-main">
        <button type="button" className="button secondary" disabled={working} aria-label="Back one frame" onClick={() => step(-1)}><span aria-hidden="true">‹</span></button>
        <button type="button" className="button primary" disabled={working} onClick={togglePlay}>{playing && !working ? "Pause" : "Play"}</button>
        <button type="button" className="button secondary" disabled={working} aria-label="Forward one frame" onClick={() => step(1)}><span aria-hidden="true">›</span></button>
      </div>
      <div className="form-video-row" role="group" aria-label="Speed">
        {SPEEDS.map((value) => (
          <button key={value} type="button" className="form-video-choice" aria-pressed={speed === value} onClick={() => setSpeed(value)}>{value}x</button>
        ))}
      </div>
      {canMark ? (
        <>
          <div className="form-video-row" role="group" aria-label="Lines and angles">
            <button type="button" className="form-video-choice" aria-pressed={lines === "on" || lines === "failed"} disabled={lines === "loading" || working} onClick={toggleLines}>Lines</button>
            {editable ? ANGLE_NAMES.map((name) => (
              <button
                key={name}
                type="button"
                className="form-video-choice"
                aria-pressed={angles.includes(name)}
                onClick={() => setAngles(ANGLE_NAMES.filter((other) => (other === name) !== angles.includes(other)))}
              >{ANGLE_LABEL[name]}</button>
            )) : null}
          </div>
          <p className="muted small">
            {lines === "failed" ? "The lines couldn't be placed for you. Pause and tap each joint to place them yourself."
              : lines === "on" ? "Pause to move a point. Angles are estimates from this camera angle."
              : "Lines draws on the lifter and shows joint angles. The first time, it downloads about 24 MB."}
          </p>
          <div className="form-video-row" role="group" aria-label="Bar path">
            <button type="button" className="form-video-choice" aria-pressed={bar !== "off"} onClick={toggleBar}>{working ? "Stop" : "Bar path"}</button>
          </div>
          {bar === "on" && reps.current.length > 1 ? (
            <div className="form-video-row form-video-reps" role="group" aria-label="Rep to show">
              <span aria-hidden="true">Rep</span>
              {reps.current.map((one, i) => (
                <button key={one.from} type="button" className="form-video-choice" aria-pressed={rep === i} aria-label={`Rep ${i + 1}`} onClick={() => { leaveSaved(); goTo(path.current[one.from]!.t + 0.001); }}>{i + 1}</button>
              ))}
            </div>
          ) : null}
          <p className="muted small" role="status">
            {barNote || (bar === "on" ? "Bar path is an estimate. It can lean with the camera angle, so compare one rep with the next."
              : "Bar path follows the end of the bar and shows one rep at a time. It starts from the frame you tap, and works best filmed side-on.")}
          </p>
          {onMark ? <button type="button" className="button secondary wide" disabled={working} onClick={mark}>Add this moment to feedback</button> : null}
        </>
      ) : null}
    </div>
  );
}
