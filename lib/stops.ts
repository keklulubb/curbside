import { type Area, locateSpot, type SpotLocation } from "@/lib/streets";

/** Looks up the street and landmark at a spot; null when unknown. */
export type SpotLocator = (lat: number, lon: number) => SpotLocation | null;

export const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type Day = (typeof DAYS)[number];

export type StopStatus = "ok" | "ok_with_decal" | "avoid" | "unclear";

export interface Meter {
  meter_id: string;
  service_status: string | null;
  vehicle_type: string | null;
  geo_point_2d: { lat: number; lon: number } | null;
  mobile_payment_number: number | string | null;
  rate_9am_6pm: string | null;
  rate_6pm_10pm: string | null;
  time_limit_9am_6pm: string | null;
  time_limit_6pm_10pm: string | null;
  time_limit_weekend_9am_6pm: string | null;
  time_limit_weekend_6pm_10pm: string | null;
  am_rush_hours: string | null;
  pm_rush_hours: string | null;
  prohibition_1_zone: string | null;
  prohibition_1_days: string | null;
  prohibition_1_time: string | null;
  prohibition_2_zone: string | null;
  prohibition_2_days: string | null;
  prohibition_2_time: string | null;
}

export interface StopOption {
  status: StopStatus;
  summary: string;
  reason: string;
  note?: string;
  rate: string | null;
  time_limit: string | null;
  max_stop_minutes?: number;
  distance_m: number;
  maps_link: string;
  pay_by_phone: string | null;
  /** Options and avoid only: nearest street, e.g. "Water St" (null when unknown). */
  street?: string | null;
  /** Options and avoid only: nearest named place or building number (null when unknown). */
  landmark?: string | null;
}

export interface CheckedAt {
  day: Day;
  time: string;
}

export type StopsResponse = (
  | {
      coverage: "metered_data";
      headline: string;
      checked_at: CheckedAt;
      options: StopOption[];
      avoid: StopOption | null;
      unclear_count: number;
    }
  | { coverage: "no_data"; headline: string }
  | { coverage: "error"; headline: string; message: string }
) & { map_link?: string };

export const NO_DATA_HEADLINE = "No city data for this street. Check the sign before you stop.";


const METERS_URL =
  "https://opendata.vancouver.ca/api/explore/v2.1/catalog/datasets/parking-meters/records";
const SELECT_FIELDS = [
  "meter_id",
  "service_status",
  "vehicle_type",
  "geo_point_2d",
  "mobile_payment_number",
  "rate_9am_6pm",
  "rate_6pm_10pm",
  "time_limit_9am_6pm",
  "time_limit_6pm_10pm",
  "time_limit_weekend_9am_6pm",
  "time_limit_weekend_6pm_10pm",
  "am_rush_hours",
  "pm_rush_hours",
  "prohibition_1_zone",
  "prohibition_1_days",
  "prohibition_1_time",
  "prohibition_2_zone",
  "prohibition_2_days",
  "prohibition_2_time",
];
const SEARCH_RADIUS_M = 150;
const FETCH_TIMEOUT_MS = 8000;
const MINUTES_PER_DAY = 1440;
const MINUTES_PER_WEEK = 7 * MINUTES_PER_DAY;
const WEEKDAYS = [0, 1, 2, 3, 4];
const CVLZ_MAX_STOP_MINUTES = 30;
const MAX_OPTIONS = 3;
export const SAME_SPOT_M = 5;
const OFF_HOURS_NOTE = "meter hours may not apply, check the meter";

/** BC has been on permanent UTC-7 since 2026-11-01, so Vancouver time is a fixed offset. */
const VANCOUVER_UTC_OFFSET_HOURS = -7;

export function vancouverNow(now: Date = new Date()): CheckedAt {
  const local = new Date(now.getTime() + VANCOUVER_UTC_OFFSET_HOURS * 3600 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    day: DAYS[(local.getUTCDay() + 6) % 7],
    time: `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}`,
  };
}

/** Parses "HH:MM" (24h) into minutes after midnight. */
export function parseClock(text: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Parses "7:00am" / "7am" / "12:30pm" / "Noon" / "Midnight" into minutes after midnight. */
function parseTimeOfDay(text: string): number | null {
  if (/^noon$/i.test(text.trim())) return 720;
  if (/^midnight$/i.test(text.trim())) return 0;
  const m = /^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?m\.?$/i.exec(text.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = m[2] ? Number(m[2]) : 0;
  if (h < 1 || h > 12 || min > 59) return null;
  return (h % 12) * 60 + (m[3].toLowerCase() === "p" ? 720 : 0) + min;
}

/** Parses "3:00pm to 7:00pm" or "Anytime" into [start, end) minutes; end may exceed 1440 for overnight. */
export function parseTimeRange(text: string): { start: number; end: number } | null {
  const t = text.trim();
  if (/^any\s*time$/i.test(t)) return { start: 0, end: MINUTES_PER_DAY };
  const m = /^(.+?)\s*(?:to|-|–)\s*(.+)$/i.exec(t);
  if (!m) return null;
  const start = parseTimeOfDay(m[1]);
  let end = parseTimeOfDay(m[2]);
  if (start === null || end === null) return null;
  if (end <= start) end += MINUTES_PER_DAY;
  return { start, end };
}

function dayIndex(text: string): number | null {
  const i = DAYS.findIndex((d) => d.toLowerCase() === text.trim().slice(0, 3).toLowerCase());
  return i === -1 ? null : i;
}

/** Parses "Mon-Sat", "Sat", "Mon, Wed-Fri", "7 Days a Week" into day indexes (Mon = 0). */
export function parseDays(text: string): number[] | null {
  const t = text.trim();
  if (/^(7 days( a week)?|daily|every ?day|all days)$/i.test(t)) return [0, 1, 2, 3, 4, 5, 6];
  const days = new Set<number>();
  for (const part of t.split(/\s*(?:,|&|\band\b)\s*/i)) {
    const range = /^([a-z]{3,})\.?\s*(?:-|–|to)\s*([a-z]{3,})\.?$/i.exec(part);
    const single = /^([a-z]{3,})\.?$/i.exec(part);
    if (range) {
      const from = dayIndex(range[1]);
      const to = dayIndex(range[2]);
      if (from === null || to === null) return null;
      for (let d = from; ; d = (d + 1) % 7) {
        days.add(d);
        if (d === to) break;
      }
    } else if (single) {
      const d = dayIndex(single[1]);
      if (d === null) return null;
      days.add(d);
    } else {
      return null;
    }
  }
  return days.size ? [...days].sort() : null;
}

/** True if the stop [start, start + duration) overlaps the time window on any of the given days. */
function overlaps(
  days: number[],
  window: { start: number; end: number },
  stopStart: number,
  stopMinutes: number,
): boolean {
  const stopEnd = stopStart + Math.max(1, stopMinutes);
  return days.some((d) => {
    const ws = d * MINUTES_PER_DAY + window.start;
    const we = d * MINUTES_PER_DAY + window.end;
    return [-MINUTES_PER_WEEK, 0, MINUTES_PER_WEEK].some(
      (shift) => ws + shift < stopEnd && stopStart < we + shift,
    );
  });
}

/** Parses "2 Hr", "30 Min", "No Time Limit" into minutes (Infinity = no limit). */
export function parseTimeLimit(text: string | null): number | null {
  if (!text) return null;
  const t = text.trim();
  if (/^no time limit$/i.test(t)) return Infinity;
  const m = /^(\d+(?:\.\d+)?)\s*(hrs?|hours?|mins?|minutes?)$/i.exec(t);
  if (!m) return null;
  return Number(m[1]) * (m[2].toLowerCase().startsWith("h") ? 60 : 1);
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(lat2 - lat1);
  const dLon = rad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(a));
}

function formatRate(rate: string | number | null): string | null {
  if (rate === null || rate === undefined || rate === "") return null;
  if (typeof rate === "number") return `$${rate.toFixed(2)}/hr`;
  return /\/\s*hr?$/i.test(rate) ? rate : `${rate}/hr`;
}

function meterPeriod(
  meter: Meter,
  day: number,
  minute: number,
): { rate: string | null; time_limit: string | null; note?: string } {
  const weekend = day >= 5;
  const daytime = {
    rate: formatRate(meter.rate_9am_6pm),
    time_limit: weekend ? meter.time_limit_weekend_9am_6pm : meter.time_limit_9am_6pm,
  };
  if (minute >= 9 * 60 && minute < 18 * 60) return daytime;
  if (minute >= 18 * 60 && minute < 22 * 60) {
    return {
      rate: formatRate(meter.rate_6pm_10pm),
      time_limit: weekend ? meter.time_limit_weekend_6pm_10pm : meter.time_limit_6pm_10pm,
    };
  }
  return { ...daytime, note: OFF_HOURS_NOTE };
}

interface Finding {
  status: StopStatus;
  reason: string;
  max_stop_minutes?: number;
  /** The posted sign, for summaries: e.g. PASSENGER ZONE / 7 Days a Week / Anytime. */
  sign?: { zone: string; days: string; time: string };
}

const SEVERITY: Record<StopStatus, number> = { ok: 0, ok_with_decal: 1, unclear: 2, avoid: 3 };

function evaluateRestrictions(
  meter: Meter,
  day: number,
  minute: number,
  stopMinutes: number,
  hasDecal: boolean,
): Finding | null {
  const findings: Finding[] = [];
  const stopStart = day * MINUTES_PER_DAY + minute;

  for (const rush of [meter.am_rush_hours, meter.pm_rush_hours]) {
    if (!rush?.trim()) continue;
    const window = parseTimeRange(rush);
    if (!window) {
      findings.push({ status: "unclear", reason: `could not read rush hours "${rush}", check the sign` });
    } else if (overlaps(WEEKDAYS, window, stopStart, stopMinutes)) {
      findings.push({ status: "avoid", reason: "rush-hour no stopping, tow zone" });
    }
  }

  const prohibitions = [
    [meter.prohibition_1_zone, meter.prohibition_1_days, meter.prohibition_1_time],
    [meter.prohibition_2_zone, meter.prohibition_2_days, meter.prohibition_2_time],
  ];
  for (const [rawZone, rawDays, rawTime] of prohibitions) {
    const zone = rawZone?.trim();
    if (!zone) continue;
    const days = rawDays ? parseDays(rawDays) : null;
    const window = rawTime ? parseTimeRange(rawTime) : null;
    if (!days || !window) {
      findings.push({ status: "unclear", reason: `could not read ${zone} hours, check the sign` });
      continue;
    }
    if (!overlaps(days, window, stopStart, stopMinutes)) continue;

    const upper = zone.toUpperCase();
    if (upper === "CVLZ") {
      findings.push(
        hasDecal
          ? {
              status: "ok_with_decal",
              reason: `commercial loading zone ${rawDays} ${rawTime}`,
              max_stop_minutes: CVLZ_MAX_STOP_MINUTES,
              sign: { zone, days: rawDays!, time: rawTime! },
            }
          : {
              status: "avoid",
              reason: "commercial loading zone, $150 ticket without a commercial decal",
            },
      );
    } else if (upper === "LOADING ZONE") {
      findings.push({ status: "unclear", reason: "loading zone, check the sign" });
    } else {
      findings.push({
        status: "avoid",
        reason: `${zone} ${rawDays} ${rawTime}`,
        sign: { zone, days: rawDays!, time: rawTime! },
      });
    }
  }

  // Most restrictive finding wins; ties keep rule order (rush hours, then prohibition 1, then 2).
  return findings.reduce<Finding | null>(
    (worst, f) => (!worst || SEVERITY[f.status] > SEVERITY[worst.status] ? f : worst),
    null,
  );
}

/** "7:00am to 6:00pm" -> "7am-6pm", "Anytime" -> "anytime". */
function shortTime(text: string): string {
  return text
    .trim()
    .replace(/:00\s*([ap]m)/gi, "$1")
    .replace(/\s+to\s+/i, "-")
    .replace(/^any\s*time$/i, "anytime");
}

function limitText(limit: string): string {
  return /^no time limit$/i.test(limit.trim()) ? "no time limit" : `${limit} limit`;
}

function locationPhrase(l: SpotLocation): string | null {
  if (l.landmarkIsAddressOnStreet) return `at ${l.landmark}`;
  const parts = [l.street && `on ${l.street}`, l.landmark && `in front of ${l.landmark}`].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

function optionSummary(o: Omit<StopOption, "summary">, sign?: Finding["sign"], location?: string | null): string {
  // With a location: "Metered spot on Water St, in front of Starbucks (37 m): ..."
  const at = (fallback: string) => (location ? ` ${location} (${o.distance_m} m)` : fallback);
  const pay = o.pay_by_phone ? ` PayByPhone ${o.pay_by_phone}.` : "";
  const note = o.note ? ` Note: ${o.note}.` : "";
  switch (o.status) {
    case "ok_with_decal": {
      const when = sign ? ` (${sign.days} ${shortTime(sign.time)})` : "";
      const tail = [o.rate, o.pay_by_phone && `PayByPhone ${o.pay_by_phone}`].filter(Boolean).join(", ");
      return `Commercial loading zone${at(`, ${o.distance_m} m`)}: OK with your decal for up to ${o.max_stop_minutes} min${when}.${tail ? ` ${tail}.` : ""}`;
    }
    case "ok": {
      const details = [o.rate, o.time_limit && limitText(o.time_limit)].filter(Boolean).join(", ");
      return `Metered spot${at(`, ${o.distance_m} m`)}${details ? `: ${details}` : ""}.${pay}${note}`;
    }
    case "avoid": {
      const why = sign
        ? `${sign.zone.toLowerCase()} (${sign.days.toLowerCase()}, ${shortTime(sign.time)})`
        : o.reason;
      return `Avoid the spot${at(` ${o.distance_m} m away`)}: ${why}.`;
    }
    case "unclear":
      return `Unclear${at(`, ${o.distance_m} m`)}: ${o.reason}.`;
  }
}

function stopsHeadline(options: StopOption[]): string {
  if (options.length === 0) return "No legal metered spots nearby for this stop. Check the sign before you stop.";
  const farthest = Math.max(...options.map((o) => o.distance_m));
  const best = options[0];
  const bestText =
    best.status === "ok_with_decal"
      ? `commercial loading zone ${best.distance_m} m away (decal, up to ${best.max_stop_minutes} min)`
      : `metered spot ${best.distance_m} m away (${[best.rate, best.time_limit && limitText(best.time_limit)].filter(Boolean).join(", ")})`;
  const spots = options.length === 1 ? "1 legal spot" : `${options.length} legal spots`;
  return `${spots} within ${farthest} m. Best: ${bestText}.${best.note ? ` Note: ${best.note}.` : ""}`;
}

export const DEFAULT_STOP_MINUTES = 5;

/** Query string for the /map page that shows the same check. */
export function mapQueryString(q: StopsQuery): string {
  const params = new URLSearchParams({
    lat: String(q.lat),
    lon: String(q.lon),
    decal: q.hasCommercialDecal ? "1" : "0",
    day: q.day,
    time: q.time,
  });
  if (q.stopMinutes !== DEFAULT_STOP_MINUTES) params.set("stop", String(q.stopMinutes));
  return params.toString().replace(/%3A/g, ":");
}

export interface StopsQuery {
  lat: number;
  lon: number;
  day: Day;
  time: string;
  stopMinutes: number;
  hasCommercialDecal: boolean;
}

export interface EvaluatedMeter {
  meter_id: string;
  lat: number;
  lon: number;
  option: StopOption;
  sign?: Finding["sign"];
}

/** Every in-service "Any Vehicle" meter with its status, nearest first. */
export function evaluateAllMeters(meters: Meter[], q: StopsQuery): EvaluatedMeter[] {
  const day = DAYS.indexOf(q.day);
  const minute = parseClock(q.time);
  if (day === -1 || minute === null) throw new Error(`invalid day/time ${q.day} ${q.time}`);

  const evaluated: EvaluatedMeter[] = [];
  for (const meter of meters) {
    if (meter.service_status !== "In Service") continue;
    if (meter.vehicle_type !== "Any Vehicle") continue;
    const point = meter.geo_point_2d;
    if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue;

    let finding: Finding = evaluateRestrictions(
      meter,
      day,
      minute,
      q.stopMinutes,
      q.hasCommercialDecal,
    ) ?? { status: "ok", reason: "regular metered parking" };
    const period = meterPeriod(meter, day, minute);
    const notes: string[] = [];
    if (finding.status === "ok" && period.note) notes.push(period.note);

    if (finding.status === "ok_with_decal" && q.stopMinutes > CVLZ_MAX_STOP_MINUTES) {
      finding = {
        status: "avoid",
        reason: `limit is ${CVLZ_MAX_STOP_MINUTES} min, your stop is ${q.stopMinutes} min`,
      };
    } else if (finding.status === "ok" && period.note !== OFF_HOURS_NOTE) {
      const limit = parseTimeLimit(period.time_limit);
      if (limit === null) {
        notes.push("check the posted time limit");
      } else if (q.stopMinutes > limit) {
        finding = {
          status: "avoid",
          reason: `limit is ${period.time_limit}, your stop is ${q.stopMinutes} min`,
        };
        notes.length = 0;
      }
    }

    const details: Omit<StopOption, "summary"> = {
      status: finding.status,
      reason: finding.reason,
      ...(notes.length ? { note: notes.join("; ") } : {}),
      rate: period.rate,
      time_limit: period.time_limit,
      ...(finding.max_stop_minutes !== undefined ? { max_stop_minutes: finding.max_stop_minutes } : {}),
      distance_m: Math.round(haversineMeters(q.lat, q.lon, point.lat, point.lon)),
      maps_link: `https://maps.apple.com/?ll=${point.lat},${point.lon}&q=Stop%20here`,
      pay_by_phone:
        meter.mobile_payment_number === null || meter.mobile_payment_number === undefined
          ? null
          : String(meter.mobile_payment_number),
    };
    const { status, ...rest } = details;
    const option: StopOption = { status, summary: optionSummary(details, finding.sign), ...rest };
    evaluated.push({ meter_id: meter.meter_id, lat: point.lat, lon: point.lon, option, sign: finding.sign });
  }
  return evaluated.sort((a, b) => a.option.distance_m - b.option.distance_m);
}

/** Adds street/landmark and leads the summary with them; keeps the plain summary when nothing is found. */
function withLocation(e: EvaluatedMeter, where: Area | SpotLocator | null | undefined): StopOption {
  const found = typeof where === "function" ? where(e.lat, e.lon) : where ? locateSpot(where, e.lat, e.lon) : null;
  const loc = found ?? { street: null, landmark: null, landmarkIsAddressOnStreet: false };
  const phrase = locationPhrase(loc);
  const { summary, ...details } = e.option;
  return {
    ...e.option,
    summary: phrase ? optionSummary(details, e.sign, phrase) : summary,
    street: loc.street,
    landmark: loc.landmark,
  };
}

/**
 * `where` (streets and places from Overpass, or a locator called for each option then the avoid spot) is optional;
 * without it summaries keep the plain wording.
 */
export function evaluateMeters(meters: Meter[], q: StopsQuery, where?: Area | SpotLocator | null): StopsResponse {
  const evaluated = evaluateAllMeters(meters, q);

  // Twin meters share a spot; never return the same place twice across options and avoid.
  const picked: EvaluatedMeter[] = [];
  const isNewSpot = (e: EvaluatedMeter) =>
    picked.every((p) => haversineMeters(p.lat, p.lon, e.lat, e.lon) > SAME_SPOT_M);
  for (const e of evaluated) {
    if (picked.length >= MAX_OPTIONS) break;
    if ((e.option.status === "ok" || e.option.status === "ok_with_decal") && isNewSpot(e)) {
      picked.push(e);
    }
  }
  const avoid = evaluated.find((e) => e.option.status === "avoid" && isNewSpot(e));
  const options = picked.map((e) => withLocation(e, where));

  return {
    coverage: "metered_data",
    headline: stopsHeadline(options),
    checked_at: { day: q.day, time: q.time },
    options,
    avoid: avoid ? withLocation(avoid, where) : null,
    unclear_count: evaluated.filter((e) => e.option.status === "unclear").length,
  };
}

/** The API caps `limit` at 100; the stops tool only needs the nearest 50. */
export const MAX_METERS_LIMIT = 100;

export async function fetchMeters(lat: number, lon: number, limit = 50): Promise<Meter[]> {
  const point = `geom'POINT(${lon} ${lat})'`;
  const params: Record<string, string> = {
    where: `within_distance(geo_point_2d, ${point}, ${SEARCH_RADIUS_M}m)`,
    order_by: `distance(geo_point_2d, ${point})`,
    select: SELECT_FIELDS.join(", "),
    limit: String(limit),
  };
  const query = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");
  const res = await fetch(`${METERS_URL}?${query}`, {
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`parking meter API returned HTTP ${res.status}`);
  const body = (await res.json()) as { results?: Meter[] };
  if (!Array.isArray(body.results)) throw new Error("parking meter API returned no results field");
  return body.results;
}
