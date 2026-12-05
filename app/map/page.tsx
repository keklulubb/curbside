import type { Metadata, Viewport } from "next";
import { io } from "next/cache";
import { headers } from "next/headers";
import Link from "next/link";
import { Suspense } from "react";
import {
  type CheckedAt,
  DEFAULT_STOP_MINUTES,
  type EvaluatedMeter,
  evaluateAllMeters,
  evaluateMeters,
  fetchMeters,
  MAX_METERS_LIMIT,
  mapQueryString,
  type StopOption,
  type StopsQuery,
  type StopStatus,
} from "@/lib/stops";
import { fetchArea } from "@/lib/streets";
import MeterMap, { type ListedSpot } from "./MeterMap";
import { type MapSearchParams, readAddr, resolveMapQuery } from "./query";
import { clock12, spotKind, spotPlace, spotTerms } from "./spot";
import { STATUS_ORDER, STATUS_STYLE } from "./status";
import { buildStretches, type Stretch } from "./stretches";

const TITLE = "Where can I stop?";
const FONT = "-apple-system, BlinkMacSystemFont, system-ui, 'Segoe UI', Roboto, sans-serif";
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f5f5f5" };

type SearchParams = Promise<MapSearchParams>;

export async function generateMetadata({ searchParams }: { searchParams: SearchParams }): Promise<Metadata> {
  const params = await searchParams;
  const query = await resolveMapQuery(params);
  if (!query) return { title: TITLE };
  const addr = readAddr(params);
  const h = await headers();
  const host = (h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000").split(",")[0].trim();
  const proto = h.get("x-forwarded-proto")?.split(",")[0].trim() ?? (host.startsWith("localhost") ? "http" : "https");
  const image = `${proto}://${host}/map/preview?${mapQueryString(query)}`;
  const description = `Parking meters near ${addr ?? "your stop"}, ${query.day} ${query.time}, commercial decal: ${query.hasCommercialDecal ? "yes" : "no"}.`;
  return {
    title: TITLE,
    description,
    openGraph: { title: TITLE, description, images: [{ url: image, width: 1200, height: 630, alt: TITLE }] },
    twitter: { card: "summary_large_image", title: TITLE, description, images: [image] },
  };
}

export default function MapPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <main
      className="min-h-dvh bg-neutral-100 pb-[max(1rem,env(safe-area-inset-bottom))] text-neutral-900"
      style={{ fontFamily: FONT }}
    >
      <Suspense fallback={<Header />}>
        <MapContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function MapContent({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const query = await resolveMapQuery(params);
  if (!query) {
    return (
      <>
        <Header />
        <Banner>Missing or invalid location in the link.</Banner>
      </>
    );
  }
  const addr = readAddr(params);
  const { lat, lon } = query;

  await io(); // the street cache and the time chips read the clock
  const area = fetchArea(lat, lon).catch(() => null);
  let meters: EvaluatedMeter[] = [];
  let options: StopOption[] = [];
  let avoid: StopOption | null = null;
  let problem: string | null = null;
  try {
    const raw = await fetchMeters(lat, lon, MAX_METERS_LIMIT);
    meters = evaluateAllMeters(raw, query);
    if (meters.length === 0) problem = "No metered parking data near here. Check the signs.";
    else {
      const result = evaluateMeters(raw, query, await area);
      if (result.coverage === "metered_data") ({ options, avoid } = result);
    }
  } catch {
    problem = "Couldn't load parking data right now. Check the signs.";
  }

  let stretches: Stretch[] = [];
  const streets = (await area)?.streets;
  if (streets && meters.length) stretches = buildStretches(streets, meters);

  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<StopStatus, number>;
  for (const m of meters) counts[m.option.status]++;

  // Options and avoid carry no coordinates; their Apple Maps link matches the meter they came from.
  const locate = (o: StopOption) => meters.find((m) => m.option.maps_link === o.maps_link);
  const spots: ListedSpot[] = [];
  options.forEach((o, i) => {
    const m = locate(o);
    if (m) spots.push({ label: String(i + 1), option: o, lat: m.lat, lon: m.lon });
  });
  const avoidMeter = avoid && locate(avoid);
  if (avoid && avoidMeter) spots.push({ label: "Avoid", option: avoid, lat: avoidMeter.lat, lon: avoidMeter.lon });

  return (
    <>
      <Header query={query} addr={addr} counts={counts} />
      <TimeChips query={query} addr={addr} params={params} />
      <div className="space-y-3 px-3">
        {problem ? <Banner>{problem}</Banner> : <BestSpot option={options[0]} />}
        <MeterMap
          destination={{ lat, lon }}
          destinationLabel={addr}
          meters={meters}
          stretches={stretches}
          spots={spots}
        />
      </div>
    </>
  );
}

function Header({
  query,
  addr,
  counts,
}: {
  query?: StopsQuery;
  addr?: string | null;
  counts?: Record<StopStatus, number>;
}) {
  return (
    <header className="px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
      <h1 className="text-[22px] font-bold leading-tight tracking-tight">{TITLE}</h1>
      <p className="mt-0.5 text-[15px] text-neutral-600">
        {query ? (
          <>
            {addr && <span className="font-medium text-neutral-900">{addr} · </span>}
            {query.day} {clock12(query.time)} · Decal: {query.hasCommercialDecal ? "yes" : "no"}
          </>
        ) : (
          "Loading…"
        )}
      </p>
      {counts && (
        <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-neutral-600" aria-label="Legend">
          {STATUS_ORDER.map((status) => (
            <li key={status} className="flex items-center gap-1">
              <span
                className="inline-block h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: STATUS_STYLE[status].color }}
              />
              {STATUS_STYLE[status].label} {counts[status]}
            </li>
          ))}
        </ul>
      )}
    </header>
  );
}

function TimeChips({ query, addr, params }: { query: StopsQuery; addr: string | null; params: MapSearchParams }) {
  type When = CheckedAt | { in: number } | null;
  const chips: { label: string; when: When }[] = [
    { label: "Now", when: null },
    { label: "+30 min", when: { in: 30 } },
    { label: "+1 hr", when: { in: 60 } },
    { label: "Mon 4:30pm", when: { day: "Mon", time: "16:30" } },
  ];
  const isNow = !params.day && !params.time && !params.in;
  const isActive = (when: When) => {
    if (!when) return isNow;
    if ("in" in when) return !params.day && !params.time && params.in === String(when.in);
    return !isNow && when.day === query.day && when.time === query.time;
  };
  const href = (when: When) => {
    const p = new URLSearchParams({ lat: String(query.lat), lon: String(query.lon), decal: query.hasCommercialDecal ? "1" : "0" });
    if (when && "in" in when) p.set("in", String(when.in));
    else if (when) {
      p.set("day", when.day);
      p.set("time", when.time);
    }
    if (query.stopMinutes !== DEFAULT_STOP_MINUTES) p.set("stop", String(query.stopMinutes));
    if (addr) p.set("addr", addr);
    return `/map?${p.toString().replace(/%3A/g, ":")}`;
  };
  return (
    <nav className="flex gap-1.5 overflow-x-auto px-3 pb-3" aria-label="Check another time">
      {chips.map(({ label, when }) => {
        const active = isActive(when);
        return (
          <Link
            key={label}
            href={href(when)}
            prefetch={false}
            aria-current={active ? "true" : undefined}
            className={`flex h-11 shrink-0 items-center rounded-full px-3.5 text-[15px] font-medium ${
              active ? "bg-neutral-900 text-white" : "bg-white text-neutral-800 shadow-sm ring-1 ring-neutral-200"
            }`}
          >
            {label}
          </Link>
        );
      })}
    </nav>
  );
}

function BestSpot({ option }: { option?: StopOption }) {
  if (!option) {
    return (
      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <p className="text-lg font-semibold">No legal spot nearby for this stop.</p>
        <p className="mt-1 text-[15px] text-neutral-600">Check the signs before you stop.</p>
      </section>
    );
  }
  const style = STATUS_STYLE[option.status];
  const place = spotPlace(option);
  return (
    <section className="rounded-2xl bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: style.color }}>
        Best spot · {spotKind(option)}
      </p>
      <h2 className="mt-1 text-xl font-bold leading-snug">{place ?? spotKind(option)}</h2>
      <p className="mt-1 text-[15px] text-neutral-700">
        {option.distance_m} m away{spotTerms(option) && ` · ${spotTerms(option)}`}
      </p>
      {option.pay_by_phone && <p className="text-[15px] text-neutral-700">PayByPhone {option.pay_by_phone}</p>}
      {option.note && <p className="mt-1 text-sm text-amber-800">{option.note}</p>}
      <a
        href={option.maps_link}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 flex h-14 w-full items-center justify-center rounded-xl bg-blue-600 text-lg font-semibold text-white active:bg-blue-700"
      >
        Navigate
      </a>
    </section>
  );
}

function Banner({ children }: { children: React.ReactNode }) {
  return <p className="rounded-2xl bg-amber-100 px-4 py-3 text-[15px] font-medium text-amber-900">{children}</p>;
}
