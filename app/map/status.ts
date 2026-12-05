import type { StopStatus } from "@/lib/stops";

export const STATUS_STYLE: Record<StopStatus, { label: string; color: string }> = {
  ok: { label: "OK to stop", color: "#16a34a" },
  ok_with_decal: { label: "OK with decal", color: "#2563eb" },
  avoid: { label: "Avoid", color: "#dc2626" },
  unclear: { label: "Unclear", color: "#6b7280" },
};

export const STATUS_ORDER: StopStatus[] = ["ok", "ok_with_decal", "avoid", "unclear"];

// Least to most cautious: where statuses share a spot or a stretch, the most cautious one shows.
export const CAUTION_ORDER: StopStatus[] = ["ok", "ok_with_decal", "unclear", "avoid"];
