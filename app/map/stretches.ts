import type { EvaluatedMeter, StopStatus } from "@/lib/stops";
import type { LatLon, Street } from "@/lib/streets";
import { CAUTION_ORDER } from "./status";

export interface Stretch {
  status: StopStatus;
  points: LatLon[];
}

const SNAP_MAX_M = 20;
const EXTEND_M = 8;
/** Meters further apart than this along a street are drawn as separate stretches. */
const MAX_GAP_M = 30;
const M_PER_DEG = 111195;

interface Snap {
  pos: number;
  status: StopStatus;
}

const caution = (s: StopStatus) => CAUTION_ORDER.indexOf(s);

/** Colors the stretch of street next to each run of same-status meters; the most cautious status wins overlaps. */
export function buildStretches(streets: Street[], meters: EvaluatedMeter[]): Stretch[] {
  if (streets.length === 0 || meters.length === 0) return [];
  const lat0 = meters[0].lat;
  const kx = M_PER_DEG * Math.cos((lat0 * Math.PI) / 180);
  const xy = ([lat, lon]: LatLon) => [lon * kx, lat * M_PER_DEG] as const;

  const lines = streets.map((s) => {
    const pts = s.points.map(xy);
    const cum = [0];
    for (let i = 1; i < pts.length; i++) {
      cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    }
    return { street: s, pts, cum, snaps: [] as Snap[] };
  });

  for (const m of meters) {
    const [px, py] = xy([m.lat, m.lon]);
    let best: { line: (typeof lines)[number]; pos: number; dist: number } | null = null;
    for (const line of lines) {
      for (let i = 1; i < line.pts.length; i++) {
        const [ax, ay] = line.pts[i - 1];
        const [bx, by] = line.pts[i];
        const len2 = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / len2));
        const dist = Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
        if (dist <= SNAP_MAX_M && (!best || dist < best.dist)) {
          best = { line, pos: line.cum[i - 1] + t * Math.sqrt(len2), dist };
        }
      }
    }
    best?.line.snaps.push({ pos: best.pos, status: m.option.status });
  }

  const stretches: Stretch[] = [];
  for (const line of lines) {
    if (line.snaps.length === 0) continue;
    const length = line.cum[line.cum.length - 1];
    const snaps = line.snaps.sort((a, b) => a.pos - b.pos);

    // Runs of same-status meters, each extended past its end meters.
    const intervals: { from: number; to: number; status: StopStatus }[] = [];
    let start = snaps[0];
    let prev = snaps[0];
    for (const s of [...snaps.slice(1), null]) {
      if (s && s.status === prev.status && s.pos - prev.pos <= MAX_GAP_M) {
        prev = s;
        continue;
      }
      intervals.push({
        from: Math.max(0, start.pos - EXTEND_M),
        to: Math.min(length, prev.pos + EXTEND_M),
        status: prev.status,
      });
      if (s) start = prev = s;
    }

    // Split at every interval end; each piece takes the most cautious status covering it.
    const cuts = [...new Set(intervals.flatMap((iv) => [iv.from, iv.to]))].sort((a, b) => a - b);
    const pieces: { from: number; to: number; status: StopStatus }[] = [];
    for (let i = 1; i < cuts.length; i++) {
      const mid = (cuts[i - 1] + cuts[i]) / 2;
      const covering = intervals.filter((iv) => iv.from <= mid && mid <= iv.to);
      if (covering.length === 0) continue;
      const status = covering.reduce((top, iv) => (caution(iv.status) > caution(top) ? iv.status : top), covering[0].status);
      const last = pieces[pieces.length - 1];
      if (last && last.status === status && last.to === cuts[i - 1]) last.to = cuts[i];
      else pieces.push({ from: cuts[i - 1], to: cuts[i], status });
    }

    for (const p of pieces) stretches.push({ status: p.status, points: slice(line.street.points, line.cum, p.from, p.to) });
  }
  // Warnings drawn last, on top.
  return stretches.sort((a, b) => caution(a.status) - caution(b.status));
}

/** The part of a polyline between two distances along it. */
function slice(points: LatLon[], cum: number[], from: number, to: number): LatLon[] {
  const at = (d: number): LatLon => {
    let i = 1;
    while (i < cum.length - 1 && cum[i] < d) i++;
    const seg = cum[i] - cum[i - 1];
    const t = seg === 0 ? 0 : (d - cum[i - 1]) / seg;
    const [a, b] = [points[i - 1], points[i]];
    return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
  };
  const inner = points.filter((_, i) => cum[i] > from && cum[i] < to);
  return [at(from), ...inner, at(to)];
}
