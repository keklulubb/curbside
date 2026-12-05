// Example:
// curl -s -X POST http://localhost:3000/api/tools/stops \
//   -H 'Content-Type: application/json' \
//   -d '{"input":{"lat":49.2842034,"lon":-123.1094277,"day":"Sat","arrival_time":"17:30","stop_minutes":5,"has_commercial_decal":true},"context":{}}'

import {
  DAYS,
  type Day,
  evaluateMeters,
  fetchMeters,
  parseClock,
  type StopsResponse,
  vancouverNow,
} from "@/lib/stops";

const DEFAULT_STOP_MINUTES = 5;

function badRequest(error: string) {
  return Response.json({ error }, { status: 400 });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return badRequest("body must be JSON");
  }
  const input = (body as { input?: Record<string, unknown> } | null)?.input;
  if (!input || typeof input !== "object") return badRequest("missing input");

  const { lat, lon, day, arrival_time, stop_minutes, has_commercial_decal } = input;
  if (typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90) {
    return badRequest("input.lat must be a number");
  }
  if (typeof lon !== "number" || !Number.isFinite(lon) || Math.abs(lon) > 180) {
    return badRequest("input.lon must be a number");
  }
  if (day !== undefined && day !== null && !DAYS.includes(day as Day)) {
    return badRequest(`input.day must be one of ${DAYS.join(", ")}`);
  }
  if (
    arrival_time !== undefined &&
    arrival_time !== null &&
    (typeof arrival_time !== "string" || parseClock(arrival_time) === null)
  ) {
    return badRequest("input.arrival_time must be HH:MM (24h)");
  }

  const now = vancouverNow();
  const checkedDay = (day as Day | undefined) ?? now.day;
  const checkedTime = arrival_time
    ? (arrival_time as string).trim().padStart(5, "0")
    : now.time;
  const stopMinutes =
    typeof stop_minutes === "number" && Number.isFinite(stop_minutes) && stop_minutes >= 0
      ? stop_minutes
      : DEFAULT_STOP_MINUTES;

  let result: StopsResponse;
  try {
    const meters = await fetchMeters(lat, lon);
    result =
      meters.length === 0
        ? { coverage: "no_data" }
        : evaluateMeters(meters, {
            lat,
            lon,
            day: checkedDay,
            time: checkedTime,
            stopMinutes,
            hasCommercialDecal: has_commercial_decal === true,
          });
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    result = {
      coverage: "error",
      message: timedOut
        ? "parking meter API timed out"
        : `parking meter lookup failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  return Response.json(result);
}
