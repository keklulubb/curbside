import type { Metadata, Viewport } from "next";
import { io } from "next/cache";
import { Suspense } from "react";
import {
  DAYS,
  type Day,
  DEFAULT_STOP_MINUTES,
  type EvaluatedMeter,
  evaluateAllMeters,
  fetchMeters,
  MAX_METERS_LIMIT,
  parseClock,
  type StopStatus,
  vancouverNow,
} from "@/lib/stops";
import MeterMap from "./MeterMap";
import { STATUS_ORDER, STATUS_STYLE } from "./status";

export const metadata: Metadata = { title: "Where can I stop?" };
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default function MapPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex h-dvh flex-col bg-white text-neutral-900">
      <Suspense fallback={<Header />}>
        <MapContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

async function MapContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const lat = Number(first(params.lat));
  const lon = Number(first(params.lon));
  if (!first(params.lat) || !first(params.lon) || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return (
      <>
        <Header />
        <Banner>Missing or invalid location in the link.</Banner>
      </>
    );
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
  const decal = first(params.decal) === "1";

  let meters: EvaluatedMeter[] = [];
  let problem: string | null = null;
  try {
    const raw = await fetchMeters(lat, lon, MAX_METERS_LIMIT);
    meters = evaluateAllMeters(raw, { lat, lon, day, time, stopMinutes, hasCommercialDecal: decal });
    if (meters.length === 0) problem = "No metered parking data near here. Check the signs.";
  } catch {
    problem = "Couldn't load parking data right now. Check the signs.";
  }

  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<StopStatus, number>;
  for (const m of meters) counts[m.option.status]++;

  return (
    <>
      <Header day={day} time={time} decal={decal} counts={counts} />
      {problem && <Banner>{problem}</Banner>}
      <div className="relative min-h-0 flex-1">
        <MeterMap destination={{ lat, lon }} meters={meters} />
      </div>
    </>
  );
}

function Header({
  day,
  time,
  decal,
  counts,
}: {
  day?: Day;
  time?: string;
  decal?: boolean;
  counts?: Record<StopStatus, number>;
}) {
  return (
    <header className="z-10 border-b border-neutral-200 bg-white px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 shadow-sm">
      <h1 className="text-xl font-bold leading-tight">Where can I stop?</h1>
      <p className="mt-0.5 text-[15px] text-neutral-700">
        {day && time ? (
          <>
            {day} {time} · Commercial decal: <strong>{decal ? "yes" : "no"}</strong>
          </>
        ) : (
          "Loading…"
        )}
      </p>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-neutral-800">
        {STATUS_ORDER.map((status) => (
          <li key={status} className="flex items-center gap-1.5">
            <span
              className="inline-block h-3.5 w-3.5 rounded-full border-2 border-white shadow-[0_0_0_1px_rgba(0,0,0,0.25)]"
              style={{ backgroundColor: STATUS_STYLE[status].color }}
            />
            {STATUS_STYLE[status].label}
            {counts && <span className="text-neutral-500">({counts[status]})</span>}
          </li>
        ))}
      </ul>
    </header>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return (
    <p className="z-10 bg-amber-100 px-4 py-2 text-[15px] font-medium text-amber-900">{children}</p>
  );
}
