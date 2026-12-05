export async function POST(request: Request) {
  const { input } = await request.json();
  const address = input?.address;
  if (typeof address !== "string") {
    return Response.json({ error: "input.address must be a string" }, { status: 400 });
  }

  // TODO 1: build the URL
  //   base: https://nominatim.openstreetmap.org/search
  //   q = address + ", Vancouver, BC"  (wrap it in encodeURIComponent)
  //   also add: format=json, limit=1, countrycodes=ca
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(address + ", Vancouver, BC")}&format=json&limit=1&countrycodes=ca`;
  console.log(url);

  const res = await fetch(url, { headers: { "User-Agent": "curbside-hackathon/0.1" } });
  const results = await res.json();

  // TODO 2: if results is empty, return { error: "not_found" }
  //   otherwise return { lat, lon, display_name } from results[0]
  //   (lat and lon come back as strings, so convert them with Number(...))
  if (results.length === 0) {
    return Response.json({ error: "not_found" });
  }

  const first = results[0];
  return Response.json({
    lat: Number(first.lat),
    lon: Number(first.lon),
    display_name: first.display_name,
  });
}