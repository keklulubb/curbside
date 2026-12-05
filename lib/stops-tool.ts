import {
  DAYS,
  DEFAULT_STOP_MINUTES,
  type Day,
  evaluateMeters,
  fetchMeters,
  type Meter,
  mapQueryString,
  NO_DATA_HEADLINE,
  parseClock,
  type StopsQuery,
  type StopsResponse,
  vancouverNow,
} from "@/lib/stops";
import { reverseSpot } from "@/lib/reverse";
import { type Area, fetchArea, type SpotLocation } from "@/lib/streets";

/** Validates a stops tool `input` (lat/lon required); returns the query or an error message. */
export function parseStopsInput(input: unknown): StopsQuery | string {
  if (!input || typeof input !== "object") return "missing input";

  const { lat, lon, day, arrival_time, stop_minutes, has_commercial_decal } = input as Record<string, unknown>;
  if (typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90) {
    return "input.lat must be a number";
  }
  if (typeof lon !== "number" || !Number.isFinite(lon) || Math.abs(lon) > 180) {
    return "input.lon must be a number";
  }
  if (day !== undefined && day !== null && !DAYS.includes(day as Day)) {
    return `input.day must be one of ${DAYS.join(", ")}`;
  }
  if (
    arrival_time !== undefined &&
    arrival_time !== null &&
    (typeof arrival_time !== "string" || parseClock(arrival_time) === null)
  ) {
    return "input.arrival_time must be HH:MM (24h)";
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

  return {
    lat,
    lon,
    day: checkedDay,
    time: checkedTime,
    stopMinutes,
    hasCommercialDecal: has_commercial_decal === true,
  };
}

/** Fetches and evaluates the meters for a query; never throws (errors become coverage "error"). */
export async function checkStops(query: StopsQuery, request: Request, addr?: string): Promise<StopsResponse> {
  // Streets and landmarks are optional: Overpass first, then Nominatim, else the plain wording.
  const area = fetchArea(query.lat, query.lon).catch((err) => {
    console.error("[streets] overpass failed:", err instanceof Error ? err.message : err);
    return null;
  });
  let result: StopsResponse;
  try {
    const meters = await fetchMeters(query.lat, query.lon);
    result =
      meters.length === 0
        ? { coverage: "no_data", headline: NO_DATA_HEADLINE }
        : await evaluateWithLocations(meters, query, await area);
  } catch (err) {
    const timedOut = err instanceof Error && err.name === "TimeoutError";
    result = {
      coverage: "error",
      headline: NO_DATA_HEADLINE,
      message: timedOut
        ? "parking meter API timed out"
        : `parking meter lookup failed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  const addrParam = addr ? `&addr=${encodeURIComponent(addr)}` : "";
  return { ...result, map_link: `${requestOrigin(request)}/map?${mapQueryString(query)}${addrParam}` };
}

/** Without Overpass data, reverse-geocodes only the spots reply_text names (best, backup, avoid). */
async function evaluateWithLocations(meters: Meter[], query: StopsQuery, area: Area | null): Promise<StopsResponse> {
  if (area) return evaluateMeters(meters, query, area);
  // The locator is called for each option, then the avoid spot.
  const spots: [number, number][] = [];
  const plain = evaluateMeters(meters, query, (lat, lon) => (spots.push([lat, lon]), null));
  if (plain.coverage !== "metered_data") return plain;
  const wanted = spots.slice(0, Math.min(2, plain.options.length));
  if (plain.avoid) wanted.push(spots[plain.options.length]);
  const found = new Map<string, SpotLocation>();
  for (const [lat, lon] of wanted) {
    const loc = await reverseSpot(lat, lon);
    if (loc) found.set(`${lat},${lon}`, loc);
  }
  if (found.size === 0) return plain;
  return evaluateMeters(meters, query, (lat, lon) => found.get(`${lat},${lon}`) ?? null);
}

function requestOrigin(request: Request): string {
  const url = new URL(request.url);
  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? url.host;
  const proto =
    request.headers.get("x-forwarded-proto")?.split(",")[0].trim() ?? url.protocol.replace(":", "");
  return `${proto}://${host.split(",")[0].trim()}`;
}
