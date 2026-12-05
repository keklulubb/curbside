import { geocode } from "@/lib/geocode";

export async function POST(request: Request) {
  const { input } = await request.json();
  const address = input?.address;
  if (typeof address !== "string") {
    return Response.json({ error: "input.address must be a string" }, { status: 400 });
  }

  const place = await geocode(address);
  if (!place) {
    return Response.json({ error: "not_found" });
  }

  return Response.json({ lat: place.lat, lon: place.lon, display_name: place.display_name });
}
