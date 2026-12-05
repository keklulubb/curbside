import type { StopOption } from "@/lib/stops";

/** "Cambie St, in front of Water Street Cafe", "322 Water St", "Howe St", or null when unknown. */
export function spotPlace(o: StopOption): string | null {
  if (o.landmark && o.street && o.landmark.endsWith(` ${o.street}`)) return o.landmark;
  const parts = [o.street, o.landmark && `in front of ${o.landmark}`].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

export function spotKind(o: StopOption): string {
  return o.status === "ok_with_decal" ? "Commercial loading zone" : "Metered spot";
}

/** "$4.00/hr · 2 Hr limit" or "$4.00/hr · up to 30 min with decal". */
export function spotTerms(o: StopOption): string {
  const limit =
    o.status === "ok_with_decal" && o.max_stop_minutes !== undefined
      ? `up to ${o.max_stop_minutes} min with decal`
      : o.time_limit && `${o.time_limit} limit`;
  return [o.rate, limit].filter(Boolean).join(" · ");
}

/** "17:30" -> "5:30pm" */
export function clock12(time: string): string {
  const [h, m] = time.split(":").map(Number);
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`;
}
