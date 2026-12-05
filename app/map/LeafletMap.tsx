"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import { CircleMarker, MapContainer, Marker, Popup, TileLayer } from "react-leaflet";
import type { EvaluatedMeter, StopStatus } from "@/lib/stops";
import { STATUS_STYLE } from "./status";

export interface LeafletMapProps {
  destination: { lat: number; lon: number };
  meters: EvaluatedMeter[];
}

const destinationIcon = L.divIcon({
  className: "",
  html: `<svg width="30" height="42" viewBox="0 0 30 42" xmlns="http://www.w3.org/2000/svg"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 41 15 41s14-15.7 14-26.1C29 7.2 22.7 1 15 1z" fill="#111827" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>`,
  iconSize: [30, 42],
  iconAnchor: [15, 41],
  popupAnchor: [0, -38],
});

// Drawn later = on top, so warnings stay visible over nearby OK meters.
const DRAW_ORDER: StopStatus[] = ["unclear", "ok", "ok_with_decal", "avoid"];

export default function LeafletMap({ destination, meters }: LeafletMapProps) {
  const points: [number, number][] = [
    [destination.lat, destination.lon],
    ...meters.map((m): [number, number] => [m.lat, m.lon]),
  ];
  const sorted = [...meters].sort(
    (a, b) => DRAW_ORDER.indexOf(a.option.status) - DRAW_ORDER.indexOf(b.option.status),
  );

  return (
    <MapContainer
      {...(points.length > 1
        ? { bounds: L.latLngBounds(points), boundsOptions: { padding: [28, 28], maxZoom: 18 } }
        : { center: points[0], zoom: 17 })}
      className="h-full w-full"
      scrollWheelZoom
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      {sorted.map((m) => {
        const o = m.option;
        const style = STATUS_STYLE[o.status];
        return (
          <CircleMarker
            key={m.meter_id}
            center={[m.lat, m.lon]}
            radius={11}
            pathOptions={{ color: "#fff", weight: 2.5, fillColor: style.color, fillOpacity: 0.95 }}
          >
            <Popup>
              <div className="min-w-[200px] text-[15px] leading-snug text-neutral-900">
                <p className="text-base font-bold" style={{ color: style.color }}>
                  {style.label}
                </p>
                <p className="mt-0.5">{o.reason}</p>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                  <dt className="text-neutral-500">Rate</dt>
                  <dd>{o.rate ?? "—"}</dd>
                  <dt className="text-neutral-500">Time limit</dt>
                  <dd>{o.time_limit ?? "—"}</dd>
                  {o.max_stop_minutes !== undefined && (
                    <>
                      <dt className="text-neutral-500">Max stop</dt>
                      <dd>{o.max_stop_minutes} min</dd>
                    </>
                  )}
                  <dt className="text-neutral-500">Distance</dt>
                  <dd>{o.distance_m} m</dd>
                  {o.pay_by_phone && (
                    <>
                      <dt className="text-neutral-500">Pay by phone</dt>
                      <dd>{o.pay_by_phone}</dd>
                    </>
                  )}
                </dl>
                {o.note && <p className="mt-1.5 text-sm text-amber-800">{o.note}</p>}
                <a
                  href={o.maps_link}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-block font-medium"
                >
                  Directions
                </a>
              </div>
            </Popup>
          </CircleMarker>
        );
      })}
      <Marker position={[destination.lat, destination.lon]} icon={destinationIcon}>
        <Popup>Your destination</Popup>
      </Marker>
    </MapContainer>
  );
}
