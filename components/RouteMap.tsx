"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import type { Feature, Geometry } from "geojson";

const colors = ["#dfff51", "#73d99f", "#ff9b73", "#70c9d4", "#dec477"];
type OverviewRoute = { name: string; lines: [number, number][][] };
type Props = { className?: string } & (
  | { overviewCount: number; slug?: never }
  | { overviewCount?: never; slug: string }
);

export default function RouteMap({ slug, overviewCount, className = "" }: Props) {
  const element = useRef<HTMLDivElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const container = element.current;
    const label = status.current;
    if (!container || !label || overviewCount === 0) return;
    const controller = new AbortController();
    const { signal } = controller;
    let map: import("leaflet").Map | undefined;

    async function load() {
      const L = await import("leaflet");
      if (signal.aborted || !container || !label) return;
      map = L.map(container, { preferCanvas: true, scrollWheelZoom: false }).setView([41.65, 21.7], 8);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 17,
        attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      }).addTo(map);
      const group = L.featureGroup().addTo(map);
      const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
      const file = slug ? `${slug}.geojson` : "overview.json";
      const response = await fetch(`${base}/trails/${file}`, { signal });
      if (!response.ok) throw new Error("Map unavailable");
      const style = (index: number) => ({ color: colors[index % colors.length], weight: 4, opacity: .95 });
      function addRoute(layer: import("leaflet").Layer, name: string) {
        const title = document.createElement("span");
        title.textContent = name;
        layer.bindTooltip(title, { sticky: true }).addTo(group);
      }
      if (slug) {
        const data = await response.json() as Feature<Geometry, { name: string }>;
        if (signal.aborted) return;
        addRoute(L.geoJSON(data, { style: style(0) }), data.properties.name);
      } else {
        const data = await response.json() as OverviewRoute[];
        if (signal.aborted) return;
        data.forEach(({ lines, name }: OverviewRoute, index: number) => {
          addRoute(L.polyline(lines, style(index)), name);
        });
      }
      const bounds = group.getBounds();
      if (!bounds.isValid()) throw new Error("Empty geometry");
      map.fitBounds(bounds, { padding: [22, 22], maxZoom: 15 });
      label.textContent = slug ? "" : `${group.getLayers().length} of ${overviewCount} published routes · Simplified overview`;
    }
    load().catch(() => {
      if (!signal.aborted) label.textContent = "Unable to display the trail map.";
    });
    return () => { controller.abort(); map?.remove(); };
  }, [slug, overviewCount]);

  if (overviewCount === 0) return <p className={className}>No published routes to display.</p>;
  return <div className="relative min-w-0">
    <div ref={element} className={`route-map ${className}`} aria-label="Interactive trail map" />
    <span role="status" ref={status} className="absolute left-2 bottom-7 bg-black/80 px-2 text-xs empty:hidden">Loading map…</span>
  </div>;
}
