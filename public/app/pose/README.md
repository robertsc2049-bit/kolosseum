Body tracking for form videos (public/app-src/utils/poseTracker.ts). It runs in
the coach's browser; videos are not sent anywhere.

- `pose_landmarker_full.task`: Google MediaPipe Pose Landmarker (Full), float16,
  unmodified, from storage.googleapis.com/mediapipe-models. Apache License 2.0
  (LICENSE.txt). SHA-256
  4eaa5eb7a98365221087693fcc286334cf0858e2eb6e15b506aa4a7ecdcec4ad
- `runtime/`: the WebAssembly runtime from the `@mediapipe/tasks-vision` package,
  copied here by the build (public/app-src/vite.config.ts), not kept in git.

The library also tries to send usage figures to Google. The app's security
policy (`connect-src 'self'`, src/security_headers.ts) stops it; keep it so.
