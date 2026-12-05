/** OSM streets, named places and addressed buildings near a point, from the Overpass API. */

export type LatLon = [lat: number, lon: number];

export interface Street {
  id: number;
  name: string | null;
  points: LatLon[];
}

/** A named shop/amenity/tourism/office place, or an addressed building (name null). */
export interface Place {
  name: string | null;
  housenumber: string | null;
  street: string | null;
  point: LatLon;
}

export interface Area {
  streets: Street[];
  places: Place[];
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

const cache = new Map<string, { at: number; area: Promise<Area> }>();

type OverpassElement = {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  geometry?: { lat: number; lon: number }[];
  tags?: Record<string, string>;
};

async function queryOverpass(lat: number, lon: number): Promise<Area> {
  const around = `(around:${STREETS_RADIUS_M},${lat},${lon})`;
  const query = [
    "[out:json][timeout:8];",
    `way${around}[highway][highway!~"^(${NOT_STREETS})$"];out tags geom;`,
    `nwr${around}[name][~"^(shop|amenity|tourism|office)$"~"."];out tags center;`,
    `nwr${around}["addr:housenumber"];out tags center;`,
  ].join("");
  const res = await fetch(OVERPASS_URL, {
    method: "POST",
    headers: { "User-Agent": USER_AGENT, "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ data: query }),
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Overpass returned HTTP ${res.status}`);
  const body = (await res.json()) as { elements?: OverpassElement[]; remark?: string };
  // Overpass reports timeouts and server errors as HTTP 200 with a remark and partial or no elements.
  if (body.remark) throw new Error(`Overpass: ${body.remark}`);
  if (!Array.isArray(body.elements)) throw new Error("Overpass returned no elements");

  const streets: Street[] = [];
  const places: Place[] = [];
  for (const e of body.elements) {
    const tags = e.tags ?? {};
    if (tags.highway && e.type === "way" && Array.isArray(e.geometry) && e.geometry.length >= 2) {
      streets.push({ id: e.id, name: tags.name ?? null, points: e.geometry.map((p): LatLon => [p.lat, p.lon]) });
      continue;
    }
    const at = e.center ?? (e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : null);
    if (!at) continue;
    const named = tags.name && (tags.shop || tags.amenity || tags.tourism || tags.office);
    if (!named && !tags["addr:housenumber"]) continue;
    places.push({
      name: named ? tags.name : null,
      housenumber: tags["addr:housenumber"] ?? null,
      street: tags["addr:street"] ?? null,
      point: [at.lat, at.lon],
    });
  }
  return { streets, places };
}

/** Cached per location (~10 m grid) in memory; failures are not cached. */
export function fetchArea(lat: number, lon: number): Promise<Area> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.area;

  const area = queryOverpass(lat, lon);
  cache.delete(key);
  cache.set(key, { at: Date.now(), area });
  while (cache.size > CACHE_MAX_ENTRIES) cache.delete(cache.keys().next().value!);
  area.catch(() => {
    if (cache.get(key)?.area === area) cache.delete(key);
  });
  return area;
}

export function fetchStreets(lat: number, lon: number): Promise<Street[]> {
  return fetchArea(lat, lon).then((a) => a.streets);
}

const STREET_MAX_M = 50;
const LANDMARK_MAX_M = 30;
const M_PER_DEG = 111195;

const DIRECTIONS: Record<string, string> = { West: "W", East: "E", North: "N", South: "S" };
const STREET_TYPES: Record<string, string> = {
  Street: "St", Avenue: "Ave", Road: "Rd", Boulevard: "Blvd", Drive: "Dr", Place: "Pl",
  Crescent: "Cres", Lane: "Ln", Highway: "Hwy", Court: "Ct", Square: "Sq", Way: "Way",
};

/** "West Hastings Street" -> "W Hastings St", "Main Street East" -> "Main St E". */
export function shortStreetName(name: string): string {
  const w = name.trim().split(/\s+/);
  if (w.length < 2) return name.trim();
  let typeAt = w.length - 1;
  if (DIRECTIONS[w[typeAt]]) {
    w[typeAt] = DIRECTIONS[w[typeAt]];
    typeAt--;
  }
  if (typeAt > 0 && STREET_TYPES[w[typeAt]]) w[typeAt] = STREET_TYPES[w[typeAt]];
  if (DIRECTIONS[w[0]] && typeAt > 0) w[0] = DIRECTIONS[w[0]];
  return w.join(" ");
}

export interface SpotLocation {
  /** Nearest named street, e.g. "Water St". */
  street: string | null;
  /** Nearest named place within 30 m, else the nearest addressed building's number. */
  landmark: string | null;
  /** True when the landmark is a building number on `street` (reads "at 322 Water St"). */
  landmarkIsAddressOnStreet: boolean;
}

type XY = readonly [x: number, y: number];

/** Street and landmark for a spot, from data already fetched for the area. */
export function locateSpot(area: Area, lat: number, lon: number): SpotLocation {
  const kx = M_PER_DEG * Math.cos((lat * Math.PI) / 180);
  const xy = ([la, lo]: LatLon): XY => [(lo - lon) * kx, (la - lat) * M_PER_DEG];

  let street: { name: string; dist: number; a: XY; b: XY } | null = null;
  for (const s of area.streets) {
    if (!s.name) continue;
    const pts = s.points.map(xy);
    for (let i = 1; i < pts.length; i++) {
      const [ax, ay] = pts[i - 1];
      const [bx, by] = pts[i];
      const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / len2));
      const dist = Math.hypot(ax + t * (bx - ax), ay + t * (by - ay));
      if (dist <= STREET_MAX_M && (!street || dist < street.dist)) street = { name: s.name, dist, a: pts[i - 1], b: pts[i] };
    }
  }

  // "In front of" must be on the spot's side of its street: compare which side of the street line each lies on.
  const side = ([px, py]: XY) =>
    street ? Math.sign((street.b[0] - street.a[0]) * (py - street.a[1]) - (street.b[1] - street.a[1]) * (px - street.a[0])) : 0;
  const spotSide = street && street.dist >= 1 ? side([0, 0]) : 0;

  const nearest = (keep: (p: Place) => boolean) => {
    let best: { place: Place; dist: number } | null = null;
    for (const p of area.places) {
      if (!keep(p) || (spotSide !== 0 && side(xy(p.point)) !== spotSide)) continue;
      const dist = Math.hypot(...xy(p.point));
      if (dist <= LANDMARK_MAX_M && (!best || dist < best.dist)) best = { place: p, dist };
    }
    return best?.place ?? null;
  };

  const streetName = street ? shortStreetName(street.name) : null;
  const named = nearest((p) => p.name !== null);
  if (named) return { street: streetName, landmark: named.name, landmarkIsAddressOnStreet: false };

  const building = nearest((p) => p.housenumber !== null);
  if (!building) return { street: streetName, landmark: null, landmarkIsAddressOnStreet: false };
  const buildingStreet = building.street ? shortStreetName(building.street) : null;
  return {
    street: streetName,
    landmark: buildingStreet ? `${building.housenumber} ${buildingStreet}` : `#${building.housenumber}`,
    landmarkIsAddressOnStreet: buildingStreet !== null && buildingStreet === streetName,
  };
}
