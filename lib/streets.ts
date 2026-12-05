/** OSM street centerlines near a point, from the Overpass API. */

export type LatLon = [lat: number, lon: number];

export interface Street {
  id: number;
  points: LatLon[];
}

const OVERPASS_URL = process.env.OVERPASS_URL ?? "https://overpass-api.de/api/interpreter";
const USER_AGENT = "curbside-map/1.0 (+https://github.com/keklulubb/curbside)";
const STREETS_RADIUS_M = 200;
const FETCH_TIMEOUT_MS = 8000;
const CACHE_TTL_MS = 6 * 3600 * 1000;
const CACHE_MAX_ENTRIES = 500;
// Roads cars park on; skips paths, alleys/parking aisles (service) and non-built ways.
const NOT_STREETS =
  "footway|path|cycleway|steps|pedestrian|corridor|elevator|bridleway|construction|proposed|platform|track|service|motorway|motorway_link";

const cache = new Map<string, { at: number; streets: Promise<Street[]> }>();

async function queryOverpass(lat: number, lon: number): Promise<Street[]> {
  const query = `[out:json][timeout:8];way(around:${STREETS_RADIUS_M},${lat},${lon})[highway][highway!~"^(${NOT_STREETS})$"];out geom;`;
  const res = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: query }),
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Overpass returned HTTP ${res.status}`);
  const body = (await res.json()) as {
    elements?: { type: string; id: number; geometry?: { lat: number; lon: number }[] }[];
    remark?: string;
  };
  // Overpass reports timeouts and server errors as HTTP 200 with a remark and partial or no elements.
  if (body.remark) throw new Error(`Overpass: ${body.remark}`);
  if (!Array.isArray(body.elements)) throw new Error("Overpass returned no elements");
  return body.elements
    .filter((e) => e.type === "way" && Array.isArray(e.geometry) && e.geometry.length >= 2)
    .map((e) => ({ id: e.id, points: e.geometry!.map((p): LatLon => [p.lat, p.lon]) }));
}

/** Cached per location (~10 m grid) in memory; failures are not cached. */
export function fetchStreets(lat: number, lon: number): Promise<Street[]> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.streets;

  const streets = queryOverpass(lat, lon);
  cache.delete(key);
  cache.set(key, { at: Date.now(), streets });
  while (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  streets.catch(() => {
    if (cache.get(key)?.streets === streets) cache.delete(key);
  });
  return streets;
}
