import type { NextFunction, Request, Response } from "express";

// Browser security headers on every response.
//
// The pages load scripts, styles, fonts and pictures only from this site.
// Exercise demo videos are the one thing shown from elsewhere: YouTube
// (no-cookie) and Vimeo players in a frame (ExerciseHowtoBody.tsx). Inline
// style attributes are allowed; inline scripts are not, and none exist.
// Uploaded videos and photos are previewed from blob: and data: URLs.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src https://www.youtube-nocookie.com https://player.vimeo.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join("; ");

// The app also compiles WebAssembly: the body tracking a coach can switch on
// for a form video (public/app/pose). It allows no other generated code, and
// connect-src stays 'self', which stops that library's usage reports to Google.
export const APP_CONTENT_SECURITY_POLICY = CONTENT_SECURITY_POLICY.replace("script-src 'self'", "script-src 'self' 'wasm-unsafe-eval'");

// A year; only sent over HTTPS (behind Caddy, req.secure comes from
// X-Forwarded-Proto via the trust proxy setting).
export const STRICT_TRANSPORT_SECURITY = "max-age=31536000; includeSubDomains";

export function securityHeaders(req: Request, res: Response, next: NextFunction): void {
  res.setHeader("Content-Security-Policy", req.path === "/app" || req.path.startsWith("/app/") ? APP_CONTENT_SECURITY_POLICY : CONTENT_SECURITY_POLICY);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
  if (req.secure) res.setHeader("Strict-Transport-Security", STRICT_TRANSPORT_SECURITY);
  next();
}
