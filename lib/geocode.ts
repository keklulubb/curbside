export interface Place {
  lat: number;
  lon: number;
  display_name: string;
  /** Neighbourhood (or suburb) name, e.g. "Gastown", when Nominatim has one. */
  area: string | null;
}

/** Looks up a Vancouver address with Nominatim; null when nothing matches. */
export async function geocode(address: string, signal?: AbortSignal): Promise<Place | null> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(address + ", Vancouver, BC")}&format=json&limit=1&countrycodes=ca&addressdetails=1`;
  console.log(url);

  const res = await fetch(url, { headers: { "User-Agent": "curbside-hackathon/0.1" }, signal });
  const results = await res.json();
  if (results.length === 0) return null;

  const first = results[0];
  return {
    lat: Number(first.lat),
    lon: Number(first.lon),
    display_name: first.display_name,
    area: first.address?.neighbourhood ?? first.address?.suburb ?? null,
  };
}
