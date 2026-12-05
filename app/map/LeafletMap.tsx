"use client";

import "leaflet/dist/leaflet.css";
import L, { type LeafletEvent } from "leaflet";
import { useEffect, useState } from "react";
import { CircleMarker, MapContainer, Marker, Polyline, Popup, TileLayer, Tooltip, useMap } from "react-leaflet";
import { type EvaluatedMeter, haversineMeters, SAME_SPOT_M, type StopStatus } from "@/lib/stops";
import { CAUTION_ORDER, STATUS_STYLE } from "./status";
import type { Stretch } from "./stretches";

/** A spot to fly to and open; `seq` changes on every tap so the same spot can be shown again. */
export interface FocusTarget {
  lat: number;
  lon: number;
  seq: number;
}

export interface LeafletMapProps {
  destination: { lat: number; lon: number };
  /** The texted address, shown on the destination pin. */
  destinationLabel?: string | null;
  focus?: FocusTarget | null;
  meters: EvaluatedMeter[];
  /** Colored street stretches; empty when street data is unavailable (dots only). */
  stretches: Stretch[];
}

const destinationIcon = L.divIcon({
  className: "",
  html: `<svg width="30" height="42" viewBox="0 0 30 42" xmlns="http://www.w3.org/2000/svg"><path d="M15 1C7.3 1 1 7.2 1 14.9 1 25.3 15 41 15 41s14-15.7 14-26.1C29 7.2 22.7 1 15 1z" fill="#111827" stroke="#fff" stroke-width="2"/><circle cx="15" cy="15" r="5" fill="#fff"/></svg>`,
  iconSize: [30, 42],
  iconAnchor: [15, 41],
  popupAnchor: [0, -38],
});

/** Twin meters sit at (nearly) the same spot; one marker lists them all so none is hidden. */
function groupBySpot(meters: EvaluatedMeter[]): EvaluatedMeter[][] {
  const groups: EvaluatedMeter[][] = [];
  for (const m of meters) {
    const group = groups.find((g) => haversineMeters(g[0].lat, g[0].lon, m.lat, m.lon) <= SAME_SPOT_M);
    if (group) group.push(m);
    else groups.push([m]);
  }
  return groups;
}

function topStatus(group: EvaluatedMeter[]): StopStatus {
  return group.reduce<StopStatus>(
    (top, m) => (CAUTION_ORDER.indexOf(m.option.status) > CAUTION_ORDER.indexOf(top) ? m.option.status : top),
    group[0].option.status,
  );
}

/** Leaflet draws markers as bare SVG paths; make them reachable by keyboard and screen readers. */
function makeAccessible(e: LeafletEvent, label: string) {
  const layer = e.target as L.CircleMarker;
  const el = layer.getElement();
  if (!el) return;
  el.setAttribute("tabindex", "0");
  el.setAttribute("role", "button");
  el.setAttribute("aria-label", label);
  let openedByKeyboard = false;
  el.addEventListener("keydown", (ev) => {
    const key = (ev as KeyboardEvent).key;
    if (key === "Enter" || key === " ") {
      ev.preventDefault();
      openedByKeyboard = true;
      layer.openPopup();
      const popupEl = layer.getPopup()?.getElement();
      if (!popupEl) return;
      popupEl.onkeydown = (pe) => {
        if (pe.key === "Escape") layer.closePopup();
      };
      const content = popupEl.querySelector<HTMLElement>(".leaflet-popup-content");
      if (content) {
        content.tabIndex = -1;
        content.focus();
      }
    }
  });
  layer.on("popupclose", () => {
    // Only take focus back if it was lost with the popup, not moved elsewhere (e.g. another marker).
    const active = document.activeElement;
    const lost = !active || active === document.body || layer.getPopup()?.getElement()?.contains(active);
    if (openedByKeyboard && lost) (el as SVGElement).focus();
    openedByKeyboard = false;
  });
}

function MeterDetails({ meter }: { meter: EvaluatedMeter }) {
  const o = meter.option;
  const style = STATUS_STYLE[o.status];
  return (
    <div>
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
    </div>
  );
}

/** Flies to the focused spot and opens the popup of the marker there. */
function FlyToFocus({ focus, markers }: { focus?: FocusTarget | null; markers: Map<string, L.CircleMarker> }) {
  const map = useMap();
  useEffect(() => {
    if (!focus) return;
    const target = [...markers.values()].find((m) => {
      const p = m.getLatLng();
      return haversineMeters(p.lat, p.lng, focus.lat, focus.lon) <= SAME_SPOT_M;
    });
    map.closePopup();
    map.flyTo([focus.lat, focus.lon], Math.max(map.getZoom(), 18), { duration: 0.6 });
    map.once("moveend", () => target?.openPopup());
  }, [focus, map, markers]);
  return null;
}

export default function LeafletMap({ destination, destinationLabel, focus, meters, stretches }: LeafletMapProps) {
  const [markers] = useState(() => new Map<string, L.CircleMarker>());
  const points: [number, number][] = [
    [destination.lat, destination.lon],
    ...meters.map((m): [number, number] => [m.lat, m.lon]),
  ];
  const groups = groupBySpot(meters).sort(
    (a, b) => CAUTION_ORDER.indexOf(topStatus(a)) - CAUTION_ORDER.indexOf(topStatus(b)),
  );

  return (
    <MapContainer
      {...(points.length > 1
        ? { bounds: L.latLngBounds(points), boundsOptions: { padding: [28, 28], maxZoom: 18 } }
        : { center: points[0], zoom: 17 })}
      className="h-full w-full"
      style={{ fontFamily: "inherit" }}
      scrollWheelZoom
    >
      <TileLayer
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        maxZoom={19}
      />
      {stretches.map((s, i) => (
        <Polyline
          key={`casing-${i}`}
          positions={s.points}
          interactive={false}
          pathOptions={{ color: "#fff", weight: 13, opacity: 0.85, lineCap: "butt" }}
        />
      ))}
      {stretches.map((s, i) => (
        <Polyline
          key={`stretch-${i}`}
          positions={s.points}
          interactive={false}
          pathOptions={{ color: STATUS_STYLE[s.status].color, weight: 9, opacity: 0.9, lineCap: "butt" }}
        />
      ))}
      {groups.map((group) => {
        const first = group[0];
        const status = topStatus(group);
        const label = `${group.length > 1 ? `${group.length} meters` : "Meter"}: ${STATUS_STYLE[status].label}, ${first.option.distance_m} m away`;
        return (
          <CircleMarker
            key={first.meter_id}
            center={[first.lat, first.lon]}
            radius={stretches.length ? 7 : 11}
            pathOptions={{ color: "#fff", weight: stretches.length ? 2 : 2.5, fillColor: STATUS_STYLE[status].color, fillOpacity: 0.95 }}
            eventHandlers={{ add: (e) => makeAccessible(e, label) }}
            ref={(m) => {
              if (!m) return;
              markers.set(first.meter_id, m);
              return () => {
                markers.delete(first.meter_id);
              };
            }}
          >
            <Popup>
              <div className="max-h-[50dvh] min-w-[200px] overflow-y-auto text-[15px] leading-snug text-neutral-900">
                {group.length > 1 && (
                  <p className="mb-1.5 text-sm text-neutral-500">{group.length} meters at this spot</p>
                )}
                <div className="divide-y divide-neutral-200">
                  {group.map((m) => (
                    <div key={m.meter_id} className="py-1.5 first:pt-0 last:pb-0">
                      <MeterDetails meter={m} />
                    </div>
                  ))}
                </div>
                <a
                  href={first.option.maps_link}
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
        {destinationLabel && (
          <Tooltip permanent direction="top" offset={[0, -40]} className="!rounded-lg !px-2 !py-0.5 !text-[13px] !font-semibold">
            {destinationLabel}
          </Tooltip>
        )}
        <Popup>{destinationLabel ?? "Your destination"}</Popup>
      </Marker>
      <FlyToFocus focus={focus} markers={markers} />
    </MapContainer>
  );
}
