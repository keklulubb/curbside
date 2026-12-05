import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";
import { type EvaluatedMeter, evaluateAllMeters, fetchMeters, MAX_METERS_LIMIT, type StopStatus } from "@/lib/stops";
import { resolveMapQuery } from "../query";
import { STATUS_ORDER, STATUS_STYLE } from "../status";

// Open Graph preview for /map links (iMessage, etc.): /map/preview?<same query as /map>

const WIDTH = 1200;
const HEIGHT = 630;
const TILE = 256;
const TILE_URL = "https://tile.openstreetmap.org";
const USER_AGENT = "curbside-map-preview/1.0 (+https://github.com/keklulubb/curbside)";
const TILE_TIMEOUT_MS = 4000;
// Least to most cautious, so warnings are drawn on top.
const DRAW_ORDER: StopStatus[] = ["ok", "ok_with_decal", "unclear", "avoid"];

/** Web Mercator world pixel coordinates at zoom z. */
function project(lat: number, lon: number, z: number) {
  const scale = TILE * 2 ** z;
  const sin = Math.sin((lat * Math.PI) / 180);
  return {
    x: ((lon + 180) / 360) * scale,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale,
  };
}

// The title banner covers the top; the map below it is centered on the destination.
const BANNER = 140;
const MAP_HEIGHT = HEIGHT - BANNER;

/** Highest zoom (<= 18) that keeps every meter on the map below the banner. */
function fitZoom(lat: number, lon: number, meters: EvaluatedMeter[]): number {
  for (let z = 18; z > 15; z--) {
    const c = project(lat, lon, z);
    const fits = meters.every((m) => {
      const p = project(m.lat, m.lon, z);
      return Math.abs(p.x - c.x) < WIDTH / 2 - 30 && Math.abs(p.y - c.y) < MAP_HEIGHT / 2 - 30;
    });
    if (fits) return z;
  }
  return 15;
}

interface Tile {
  src: string;
  left: number;
  top: number;
}

/** OSM tiles covering the image, as data URLs; null if any tile fails (we fall back to a plain background). */
async function fetchTiles(z: number, originX: number, originY: number): Promise<Tile[] | null> {
  const jobs: Promise<Tile>[] = [];
  for (let tx = Math.floor(originX / TILE); tx * TILE < originX + WIDTH; tx++) {
    for (let ty = Math.floor((originY + BANNER) / TILE); ty * TILE < originY + HEIGHT; ty++) {
      jobs.push(
        fetch(`${TILE_URL}/${z}/${tx}/${ty}.png`, {
          headers: { "User-Agent": USER_AGENT },
          signal: AbortSignal.timeout(TILE_TIMEOUT_MS),
        }).then(async (res) => {
          if (!res.ok) throw new Error(`tile HTTP ${res.status}`);
          const png = Buffer.from(await res.arrayBuffer()).toString("base64");
          return { src: `data:image/png;base64,${png}`, left: tx * TILE - originX, top: ty * TILE - originY };
        }),
      );
    }
  }
  try {
    return await Promise.all(jobs);
  } catch {
    return null;
  }
}

export async function GET(request: NextRequest) {
  const query = await resolveMapQuery(Object.fromEntries(request.nextUrl.searchParams));

  let meters: EvaluatedMeter[] = [];
  if (query) {
    try {
      meters = evaluateAllMeters(await fetchMeters(query.lat, query.lon, MAX_METERS_LIMIT), query);
    } catch {
      // Still render the title and pin; the page itself explains the problem.
    }
  }
  meters.sort((a, b) => DRAW_ORDER.indexOf(a.option.status) - DRAW_ORDER.indexOf(b.option.status));

  const z = query ? fitZoom(query.lat, query.lon, meters) : 0;
  const center = query ? project(query.lat, query.lon, z) : { x: 0, y: 0 };
  const originX = center.x - WIDTH / 2;
  const originY = center.y - BANNER - MAP_HEIGHT / 2;
  const tiles = query ? await fetchTiles(z, originX, originY) : null;

  const counts = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<StopStatus, number>;
  for (const m of meters) counts[m.option.status]++;

  return new ImageResponse(
    (
      <div style={{ width: WIDTH, height: HEIGHT, display: "flex", position: "relative", background: "#f3f4f6" }}>
        {tiles?.map((t) => (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
          <img
            key={`${t.left},${t.top}`}
            src={t.src}
            width={TILE}
            height={TILE}
            style={{ position: "absolute", left: t.left, top: t.top }}
          />
        ))}
        {meters.map((m) => {
          const p = project(m.lat, m.lon, z);
          return (
            <div
              key={m.meter_id}
              style={{
                position: "absolute",
                left: p.x - originX - 14,
                top: p.y - originY - 14,
                width: 28,
                height: 28,
                borderRadius: 14,
                background: STATUS_STYLE[m.option.status].color,
                border: "4px solid white",
                boxShadow: "0 1px 4px rgba(0,0,0,0.45)",
              }}
            />
          );
        })}
        {query && (
          <svg
            width={60}
            height={84}
            viewBox="0 0 30 42"
            style={{ position: "absolute", left: WIDTH / 2 - 30, top: BANNER + MAP_HEIGHT / 2 - 82 }}
          >
            <path
              d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 41 15 41s14-15.7 14-26.1C29 7.2 22.7 1 15 1z"
              fill="#111827"
              stroke="#fff"
              strokeWidth={2}
            />
            <circle cx={15} cy={15} r={5} fill="#fff" />
          </svg>
        )}
        <div
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            width: WIDTH,
            height: BANNER,
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 40px",
            background: "white",
            borderBottom: "1px solid #e5e7eb",
            boxShadow: "0 2px 10px rgba(0,0,0,0.18)",
            color: "#111827",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 56, fontWeight: 700, lineHeight: 1.1 }}>Where can I stop?</div>
            {query && (
              <div style={{ marginTop: 6, fontSize: 30, color: "#374151" }}>
                {`${query.day} ${query.time} · Commercial decal: ${query.hasCommercialDecal ? "yes" : "no"}`}
              </div>
            )}
          </div>
          {meters.length > 0 && (
            <div style={{ display: "flex", flexDirection: "column", fontSize: 25, color: "#1f2937" }}>
              {STATUS_ORDER.filter((s) => counts[s] > 0).map((s) => (
                <div key={s} style={{ display: "flex", alignItems: "center", margin: "2px 0" }}>
                  <div
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 11,
                      marginRight: 10,
                      background: STATUS_STYLE[s].color,
                      border: "3px solid white",
                      boxShadow: "0 0 0 1px rgba(0,0,0,0.25)",
                    }}
                  />
                  {`${STATUS_STYLE[s].label} (${counts[s]})`}
                </div>
              ))}
            </div>
          )}
        </div>
        {tiles && (
          <div
            style={{
              position: "absolute",
              right: 0,
              bottom: 0,
              padding: "4px 10px",
              fontSize: 16,
              color: "#374151",
              background: "rgba(255,255,255,0.8)",
            }}
          >
            © OpenStreetMap contributors
          </div>
        )}
      </div>
    ),
    {
      width: WIDTH,
      height: HEIGHT,
      headers: { "Cache-Control": "public, max-age=600, s-maxage=600" },
    },
  );
}
