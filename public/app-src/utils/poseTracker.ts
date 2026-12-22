import { type Points, type SideVotes, pointsFrom } from "./poseAngles";

// Finds the lifter's joints in a video frame, in this browser: the video goes
// nowhere. Fetched (about 24 MB) the first time a coach turns the lines on.
export type PoseTracker = { find: (video: HTMLVideoElement, votes: SideVotes) => Points };

// Kept by browsers under this name: change it with the package or the model.
const VERSION = "1.5.0";

let loading: Promise<PoseTracker> | null = null;

async function load(): Promise<PoseTracker> {
  const { PoseLandmarker } = await import("@mediapipe/tasks-vision");
  const files = { wasmLoaderPath: `/app/pose/runtime/vision_wasm_internal.js?v=${VERSION}`, wasmBinaryPath: `/app/pose/runtime/vision_wasm_internal.wasm?v=${VERSION}` };
  const make = (delegate: "GPU" | "CPU") => PoseLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: `/app/pose/pose_landmarker_full.task?v=${VERSION}`, delegate },
    runningMode: "IMAGE",
    numPoses: 1
  });
  const landmarker = await make("GPU").catch(() => make("CPU"));
  return { find: (video, votes) => pointsFrom(landmarker.detect(video).landmarks[0], votes) };
}

export function loadPoseTracker(): Promise<PoseTracker> {
  loading ??= load().catch((error: unknown) => {
    loading = null; // so it can be tried again
    throw error;
  });
  return loading;
}
