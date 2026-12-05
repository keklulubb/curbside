// Example:
// curl -s -X POST http://localhost:3000/api/tools/plan \
//   -H 'Content-Type: application/json' \
//   -d '{"input":{"address":"322 Water St","day":"Sat","arrival_time":"17:30","has_commercial_decal":true},"context":{}}'

import { geocode } from "@/lib/geocode";
import type { StopsResponse } from "@/lib/stops";
import { checkStops, parseStopsInput } from "@/lib/stops-tool";

const NOT_FOUND_REPLY = "I couldn't find that address in Vancouver. Can you send the street number and name?";
const GEOCODE_FAILED_REPLY = "I couldn't look up that address right now. Check the sign before you stop.";
const GEOCODE_TIMEOUT_MS = 8000;

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "body must be JSON" }, { status: 400 });
  }
  const input = (body as { input?: Record<string, unknown> } | null)?.input;
  const address = typeof input?.address === "string" ? input.address.trim() : "";
  if (!address) return Response.json({ error: "input.address must be a non-empty string" }, { status: 400 });

  let place;
  try {
    place = await geocode(address, AbortSignal.timeout(GEOCODE_TIMEOUT_MS));
  } catch (err) {
    console.error("[plan] geocode failed", err);
    return Response.json({ reply_text: GEOCODE_FAILED_REPLY, error: "geocode_failed" });
  }
  if (!place) return Response.json({ reply_text: NOT_FOUND_REPLY, error: "not_found" });
  if (!place.house_number) {
    return Response.json({
      reply_text: `I found ${place.street} but not that number. Can you check the number or send the nearest cross street?`,
      error: "street_only",
    });
  }

  const query = parseStopsInput({ ...input, lat: place.lat, lon: place.lon });
  if (typeof query === "string") return Response.json({ error: query }, { status: 400 });

  const stops = await checkStops(query, request, address);
  const label = place.area ? `${address} (${place.area})` : address;
  return Response.json({
    reply_text: replyText(label, stops),
    address: { display_name: place.display_name, lat: place.lat, lon: place.lon },
    ...stops,
  });
}

function replyText(label: string, stops: StopsResponse): string {
  const lines: string[] = [];
  if (stops.coverage === "metered_data") {
    lines.push(`${label}, ${stops.checked_at.day} ${stops.checked_at.time}:`, stops.headline);
    stops.options.forEach((o, i) => lines.push(`${i + 1}) ${o.summary}`));
    if (stops.avoid) lines.push(`Avoid: ${stops.avoid.summary.replace(/^Avoid\s+/, "")}`);
  } else {
    lines.push(stops.headline);
  }
  if (stops.map_link) lines.push(`Map: ${stops.map_link}`);
  return lines.join("\n");
}
