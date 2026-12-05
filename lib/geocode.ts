import { noteNominatimRequest } from "@/lib/reverse";

export interface Place {
  lat: number;
  lon: number;
  display_name: string;
  /** Neighbourhood (or suburb) name, e.g. "Gastown", when Nominatim has one. */
  area: string | null;
  /** Null when Nominatim matched only the street (or a place), not the house number. */
  house_number: string | null;
  /** Street name, e.g. "East 20th Avenue" (falls back to the first part of display_name). */
  street: string;
}

/** Looks up a Vancouver address with Nominatim; null when nothing matches. */
export async function geocode(address: string, signal?: AbortSignal): Promise<Place | null> {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(address + ", Vancouver, BC")}&format=json&limit=1&countrycodes=ca&addressdetails=1`;
  console.log(url);

  noteNominatimRequest();
  const res = await fetch(url, { headers: { "User-Agent": "curbside-hackathon/0.1" }, signal });
  const results = await res.json();
  if (results.length === 0) return null;

  const first = results[0];
  return {
    lat: Number(first.lat),
    lon: Number(first.lon),
    display_name: first.display_name,
    area: first.address?.neighbourhood ?? first.address?.suburb ?? null,
    house_number: first.address?.house_number ?? null,
    street: first.address?.road ?? String(first.display_name).split(",")[0],
  };
}
