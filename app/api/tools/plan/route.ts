// Example:
// curl -s -X POST http://localhost:3000/api/tools/plan \
//   -H 'Content-Type: application/json' \
//   -d '{"input":{"address":"322 Water St","day":"Sat","arrival_time":"17:30","has_commercial_decal":true},"context":{}}'

import { geocode } from "@/lib/geocode";
import type { StopOption, StopsResponse } from "@/lib/stops";
import { checkStops, parseStopsInput } from "@/lib/stops-tool";

const NOT_FOUND_REPLY = "Hmm, I couldn't find that address in Vancouver. Can you send me the street number and name?";
const GEOCODE_FAILED_REPLY = "Sorry, I can't look up addresses right now. Check the signs when you get there.";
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
      reply_text: streetOnlyReply(address, place.street),
      error: "street_only",
    });
  }

  const query = parseStopsInput({ ...input, lat: place.lat, lon: place.lon });
  if (typeof query === "string") return Response.json({ error: query }, { status: 400 });

  const stops = await checkStops(query, request, address);
  return Response.json({
    reply_text: replyText(address, stops),
    address: { display_name: place.display_name, lat: place.lat, lon: place.lon },
    ...stops,
  });
}

function streetOnlyReply(address: string, street: string | null): string {
  const number = address.match(/^\s*(\d+[a-z]?)\b/i)?.[1];
  return `I found ${street ?? "that street"}, but not ${number ? `number ${number}` : "that number"}. Can you double-check the number or send me the nearest cross street?`;
}

/** Friendly dispatcher-style text, a few short lines, built from the same facts as the JSON. */
function replyText(address: string, stops: StopsResponse): string {
  const lines: string[] = [];
  if (stops.coverage === "metered_data") {
    const [best, backup] = stops.options;
    if (best) {
      lines.push(`Best spot near ${address}: ${bestText(best)}`);
      if (backup) lines.push(`Backup: ${backupText(backup)}`);
    } else {
      lines.push(`Sorry, I don't see a legal metered spot near ${address} for this stop. Check the signs when you get there.`);
    }
    if (stops.avoid) lines.push(`Skip the spot ${where(stops.avoid)}: ${avoidWhy(stops.avoid.reason)}.`);
  } else if (stops.coverage === "no_data") {
    lines.push(`I don't have city parking data for ${address}, so check the signs when you get there.`);
  } else {
    lines.push(`I can't reach the city parking data right now, so check the signs when you get there.`);
  }
  if (stops.map_link) lines.push(`Map: ${stops.map_link}`);
  return lines.join("\n");
}

/** "on Cambie St, in front of Water Street Cafe" / "at 322 Water St" / "on Water St" / "" */
function onStreet(o: StopOption): string {
  if (o.landmark && o.street && o.landmark.endsWith(` ${o.street}`)) return `at ${o.landmark}`;
  return [o.street && `on ${o.street}`, o.landmark && `in front of ${o.landmark}`].filter(Boolean).join(", ");
}

/** For the avoid line: "in front of Herschel Supply", else "on Water St, 44 m away", else "44 m away". */
function where(o: StopOption): string {
  if (o.landmark) return o.street && o.landmark.endsWith(` ${o.street}`) ? `at ${o.landmark}` : `in front of ${o.landmark}`;
  return o.street ? `on ${o.street}, ${o.distance_m} m away` : `${o.distance_m} m away`;
}

function bestText(o: StopOption): string {
  const at = onStreet(o);
  const pay = o.pay_by_phone ? `PayByPhone ${o.pay_by_phone}` : null;
  const note = noteText(o);
  if (o.status === "ok_with_decal") {
    const details = [o.rate && shortRate(o.rate), pay].filter(Boolean).join(", ");
    return `the commercial loading zone ${at ? `${at}, ` : ""}${o.distance_m} m away. With your decal you can stop there for up to ${o.max_stop_minutes} min${details ? ` (${details})` : ""}.${note}`;
  }
  const details = [o.rate && shortRate(o.rate), o.time_limit && shortLimit(o.time_limit), pay].filter(Boolean).join(", ");
  return `the metered spot ${at ? `${at}, ` : ""}${o.distance_m} m away${details ? ` (${details})` : ""}.${note}`;
}

function backupText(o: StopOption): string {
  if (o.status === "ok_with_decal") {
    const at = onStreet(o);
    return `the commercial loading zone ${at ? `${at}, ` : ""}${o.distance_m} m away (with your decal, up to ${o.max_stop_minutes} min).`;
  }
  const at = onStreet(o).replace(/^(on|at) /, "");
  const details = [o.rate && shortRate(o.rate), o.time_limit && shortLimit(o.time_limit)].filter(Boolean).join(", ");
  return `${at ? `${at}, ` : "a metered spot "}${o.distance_m} m away${details ? ` (${details})` : ""}.${noteText(o)}`;
}

/** " Meter hours may not apply, check the meter." or "" */
function noteText(o: StopOption): string {
  return o.note ? ` ${o.note[0].toUpperCase()}${o.note.slice(1)}.` : "";
}

/** "$4.00/hr" -> "$4/hr" */
function shortRate(rate: string): string {
  return rate.replace(/\$(\d+)\.00\b/g, "$$$1");
}

/** "2 Hr" -> "2 hr max", "30 Min" -> "30 min max", "No Time Limit" -> "no time limit" */
function shortLimit(limit: string): string {
  const l = limit.trim().toLowerCase();
  return /^\d/.test(l) ? `${l} max` : l;
}

function avoidWhy(reason: string): string {
  if (/^rush-hour/.test(reason)) return "it's a rush-hour tow zone";
  if (/^commercial loading zone, \$150/.test(reason)) return "it's a commercial loading zone ($150 ticket without a decal)";
  const limit = reason.match(/^limit is (.+), your stop is (\d+) min$/);
  if (limit) return `the limit is ${shortLimit(limit[1]).replace(/ max$/, "")} and your stop is ${limit[2]} min`;
  const zone = reason.match(/^([A-Z][A-Z\s/&-]*[A-Z])\b/)?.[1].toLowerCase();
  if (zone === "no stopping") return "it's a no-stopping zone";
  if (zone) return zone.includes("zone") ? `it's ${/^[aeiou]/.test(zone) ? "an" : "a"} ${zone}` : `it's ${zone}`;
  return reason;
}
