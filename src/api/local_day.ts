// DEV NOTE: The athlete's own calendar day. The app sends how far their clock
// is from UTC (minutes east) with every request, so a Sunday evening session
// in New York belongs to the week just ending, and a Saturday match in Sydney
// is Saturday there. No header, or one that isn't an offset, means UTC.
import type { Request } from "express";

export function utcOffsetMinutes(request: Pick<Request, "headers">): number {
  const raw = request.headers?.["x-kolosseum-utc-offset"];
  const value = typeof raw === "string" && /^-?[0-9]{1,3}$/u.test(raw) ? Number(raw) : 0;
  return value >= -720 && value <= 840 ? value : 0;
}

// A moment shifted so its UTC calendar fields read as the athlete's local day.
export function localClock(now: Date, offsetMinutes: number): Date {
  return new Date(now.getTime() + offsetMinutes * 60_000);
}
