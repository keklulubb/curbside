"use client";

import dynamic from "next/dynamic";
import type { LeafletMapProps } from "./LeafletMap";

const LeafletMap = dynamic(() => import("./LeafletMap"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-neutral-100" />,
});

export default function MeterMap(props: LeafletMapProps) {
  return <LeafletMap {...props} />;
}
