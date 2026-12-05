import { shortStreetName, type SpotLocation, USER_AGENT } from "@/lib/streets";

// Fallback when Overpass is down: Nominatim reverse geocoding for a few spots.
// Nominatim allows 1 request/s, so requests run one at a time, at least 1.1 s apart.

const REVERSE_URL = "https://nominatim.openstreetmap.org/reverse";
const TIMEOUT_MS = 3000;
const MIN_GAP_MS = 1100;
const CACHE_TTL_MS = 6 * 3600 * 1000;
const CACHE_MAX_ENTRIES = 500;
/** Result classes whose name is an area or a road, not something in front of the spot. */
const NOT_LANDMARKS = new Set(["highway", "place", "boundary", "landuse", "railway", "natural", "waterway"]);

const cache = new Map<string, { at: number; loc: SpotLocation }>();
let queue: Promise<unknown> = Promise.resolve();
let lastRequestAt = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Call when another Nominatim request (e.g. the address search) starts, so reverse lookups keep the 1 s gap. */
export function noteNominatimRequest(): void {
  lastRequestAt = Math.max(lastRequestAt, Date.now());
}

/** Street and landmark at a spot from Nominatim; null when the lookup fails. */
export function reverseSpot(lat: number, lon: number): Promise<SpotLocation | null> {
  const key = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return Promise.resolve(hit.loc);

  const run = queue.then(async () => {
    const cached = cache.get(key);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.loc;
    const wait = lastRequestAt + MIN_GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
    try {
      const loc = await lookup(lat, lon);
      cache.delete(key);
      cache.set(key, { at: Date.now(), loc });
      while (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
      return loc;
    } catch (err) {
      console.error("[reverse] nominatim failed", err);
      return null;
    }
  });
  queue = run;
  return run;
}

interface ReverseResult {
  error?: string;
  class?: string;
  name?: string;
  address?: { road?: string; house_number?: string };
}

async function lookup(lat: number, lon: number): Promise<SpotLocation> {
  const params = new URLSearchParams({
    lat: String(lat),
    lon: String(lon),
    format: "json",
    zoom: "18",
    addressdetails: "1",
  });
  const res = await fetch(`${REVERSE_URL}?${params}`, {
    headers: { "User-Agent": USER_AGENT },
    cache: "no-store",
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`nominatim returned HTTP ${res.status}`);
  const body = (await res.json()) as ReverseResult;
  const road = body.address?.road;
  const street = road ? shortStreetName(road) : null;
  // Names like "980 Howe" are addresses, not landmarks; the house number covers those.
  const name =
    body.name && !NOT_LANDMARKS.has(body.class ?? "") && body.name !== road && !/^\d/.test(body.name)
      ? body.name
      : null;
  const number = body.address?.house_number;
  const landmark = name ?? (number && street ? `${number} ${street}` : null);
  return { street, landmark, landmarkIsAddressOnStreet: !name && landmark !== null };
}
