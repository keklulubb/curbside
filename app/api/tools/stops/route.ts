// Example:
// curl -s -X POST http://localhost:3000/api/tools/stops \
//   -H 'Content-Type: application/json' \
//   -d '{"input":{"lat":49.2842034,"lon":-123.1094277,"day":"Sat","arrival_time":"17:30","stop_minutes":5,"has_commercial_decal":true},"context":{}}'

import { checkStops, parseStopsInput } from "@/lib/stops-tool";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "body must be JSON" }, { status: 400 });
  }
  const query = parseStopsInput((body as { input?: unknown } | null)?.input);
  if (typeof query === "string") return Response.json({ error: query }, { status: 400 });
  return Response.json(await checkStops(query, request));
}
