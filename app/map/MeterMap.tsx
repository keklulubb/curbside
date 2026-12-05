"use client";

import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import type { StopOption } from "@/lib/stops";
import type { FocusTarget, LeafletMapProps } from "./LeafletMap";
import { spotKind, spotPlace, spotTerms } from "./spot";
import { STATUS_STYLE } from "./status";

const LeafletMap = dynamic(() => import("./LeafletMap"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-neutral-200" />,
});

/** A suggested or avoid spot listed under the map. */
export interface ListedSpot {
  label: string;
  option: StopOption;
  lat: number;
  lon: number;
}

export default function MeterMap({ spots, ...props }: Omit<LeafletMapProps, "focus"> & { spots: ListedSpot[] }) {
  const [focus, setFocus] = useState<FocusTarget | null>(null);
  const mapRef = useRef<HTMLDivElement>(null);
  const show = (s: ListedSpot) => {
    setFocus({ lat: s.lat, lon: s.lon, seq: (focus?.seq ?? 0) + 1 });
    mapRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <>
      <div ref={mapRef} className="h-[55dvh] min-h-72 overflow-hidden rounded-2xl bg-white shadow-sm">
        <LeafletMap {...props} focus={focus} />
      </div>
      {spots.length > 0 && (
        <ul className="divide-y divide-neutral-100 overflow-hidden rounded-2xl bg-white shadow-sm">
          {spots.map((s) => {
            const o = s.option;
            const avoid = o.status === "avoid";
            return (
              <li key={s.label}>
                <button
                  type="button"
                  onClick={() => show(s)}
                  className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left active:bg-neutral-100"
                >
                  <span
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
                    style={{ backgroundColor: STATUS_STYLE[o.status].color }}
                    aria-hidden
                  >
                    {avoid ? "!" : s.label}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[16px] font-semibold leading-snug">
                      {avoid ? "Avoid: " : ""}
                      {spotPlace(o) ?? spotKind(o)}
                    </span>
                    <span className="block text-sm text-neutral-600">
                      {o.distance_m} m · {avoid ? avoidWhy(o) : `${spotKind(o)}${spotTerms(o) && ` · ${spotTerms(o)}`}`}
                    </span>
                  </span>
                  <span className="text-xl text-neutral-400" aria-hidden>
                    ›
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** "passenger zone (7 days a week, anytime)" from "Avoid the spot ... (44 m): passenger zone (...)." */
function avoidWhy(o: StopOption): string {
  const i = o.summary.lastIndexOf("m): ");
  return i === -1 ? o.reason : o.summary.slice(i + 4).replace(/\.$/, "");
}
