import { io } from "next/cache";
import { DAYS, type Day, DEFAULT_STOP_MINUTES, parseClock, type StopsQuery, vancouverNow } from "@/lib/stops";

export type MapSearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Reads /map?lat=..&lon=..&decal=1|0&day=..&time=..&stop=..; day/time default to now in Vancouver. */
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
    const now = vancouverNow();
    day ??= now.day;
    time ??= now.time;
  }
  const stopParam = Number(first(params.stop));
  const stopMinutes = Number.isFinite(stopParam) && stopParam >= 0 ? stopParam : DEFAULT_STOP_MINUTES;
  return { lat, lon, day, time, stopMinutes, hasCommercialDecal: first(params.decal) === "1" };
}
