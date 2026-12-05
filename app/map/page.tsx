import type { Metadata, Viewport } from "next";
import { io } from "next/cache";
import { headers } from "next/headers";
import { Suspense } from "react";
import {
  type Day,
  type EvaluatedMeter,
  evaluateAllMeters,
  fetchMeters,
  MAX_METERS_LIMIT,
  mapQueryString,
  type StopStatus,
} from "@/lib/stops";
import { fetchStreets } from "@/lib/streets";
import MeterMap from "./MeterMap";
import { type MapSearchParams, resolveMapQuery } from "./query";
import { STATUS_ORDER, STATUS_STYLE } from "./status";
import { buildStretches, type Stretch } from "./stretches";

const TITLE = "Where can I stop?";
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#ffffff" };

type SearchParams = Promise<MapSearchParams>;

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const query = await resolveMapQuery(await searchParams);
  if (!query) return { title: TITLE };
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000").split(",")[0].trim();
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() ?? (host.startsWith("localhost") ? "http" : "https");
  const image = `${proto}://${host}/map/preview?${mapQueryString(query)}`;
  const description = `Parking meters near your stop, ${query.day} ${query.time}, commercial decal: ${query.hasCommercialDecal ? "yes" : "no"}.`;
  return {
    title: TITLE,
    description,
    openGraph: { title: TITLE, description, images: [{ url: image, width: 1200, height: 630, alt: TITLE }] },
    twitter: { card: "summary_large_image", title: TITLE, description, images: [image] },
  };
}

export default function MapPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main className="flex h-dvh flex-col bg-white text-neutral-900">
      <Suspense fallback={<Header />}>
        <MapContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function MapContent({ searchParams }: { searchParams: SearchParams }) {
  const query = await resolveMapQuery(await searchParams);
  if (!query) {
    return (
      <>
        <Header />
        <Banner>Missing or invalid location in the link.</Banner>
      </>
    );
  }
  const { lat, lon, day, time, hasCommercialDecal: decal } = query;

  await io(); // the street cache reads the clock
  const streets = fetchStreets(lat, lon).catch(() => null);
  let meters: EvaluatedMeter[] = [];
  let problem: string | null = null;
  try {
    const raw = await fetchMeters(lat, lon, MAX_METERS_LIMIT);
    meters = evaluateAllMeters(raw, query);
    if (meters.length === 0) problem = "No metered parking data near here. Check the signs.";
  } catch {
    problem = "Couldn't load parking data right now. Check the signs.";
  }

  let stretches: Stretch[] = [];
  const streetLines = await streets;
  if (streetLines && meters.length) stretches = buildStretches(streetLines, meters);

  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<StopStatus, number>;
  for (const m of meters) counts[m.option.status]++;

  return (
    <>
      <Header day={day} time={time} decal={decal} counts={counts} />
      {problem && <Banner>{problem}</Banner>}
      <div className="relative min-h-0 flex-1">
        <MeterMap destination={{ lat, lon }} meters={meters} stretches={stretches} />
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
