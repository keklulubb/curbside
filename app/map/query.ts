import { io } from "next/cache";
import { type CheckedAt, DAYS, type Day, DEFAULT_STOP_MINUTES, parseClock, type StopsQuery, vancouverNow } from "@/lib/stops";

export type MapSearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads /map?lat=..&lon=..&decal=1|0&day=..&time=..&in=..&stop=..; day/time default to now (+in minutes) in Vancouver. */
export async function resolveMapQuery(params: MapSearchParams): Promise<StopsQuery | null> {
  const lat = Number(first(params.lat));
  const lon = Number(first(params.lon));
  if (!first(params.lat) || !first(params.lon) || !(Math.abs(lat) <= 85) || !(Math.abs(lon) <= 180)) {
    return null;
  }

  const dayParam = first(params.day);
  const timeParam = first(params.time)?.trim();
  let day = DAYS.includes(dayParam as Day) ? (dayParam as Day) : undefined;
  let time = timeParam && parseClock(timeParam) !== null ? timeParam.padStart(5, "0") : undefined;
  if (!day || !time) {
    await io();
    // in=30: minutes from when the page is opened, so a time chip tapped later still means "in 30 min".
    const inParam = Number(first(params.in));
    const now = Number.isFinite(inParam) && inParam > 0 && inParam <= 1440 ? vancouverIn(inParam) : vancouverNow();
    day ??= now.day;
    time ??= now.time;
  }
  const stopParam = Number(first(params.stop));
  const stopMinutes = Number.isFinite(stopParam) && stopParam >= 0 ? stopParam : DEFAULT_STOP_MINUTES;
  return { lat, lon, day, time, stopMinutes, hasCommercialDecal: first(params.decal) === "1" };
}

/** Destination label from map_link's addr= (the address the driver texted), if any. */
export function readAddr(params: MapSearchParams): string | null {
  const addr = first(params.addr)?.trim().slice(0, 120);
  return addr || null;
}

/** Vancouver day and time `minutes` from now (call after `io()`). */
function vancouverIn(minutes: number): CheckedAt {
  return vancouverNow(new Date(Date.now() + minutes * 60_000));
}
