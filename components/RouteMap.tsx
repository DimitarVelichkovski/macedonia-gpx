"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

const colors = ["#dfff51", "#73d99f", "#ff9b73", "#70c9d4", "#dec477"];

export default function RouteMap({ slugs, className = "" }: { slugs: string[]; className?: string }) {
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!element.current) return;
    let alive = true;
    let map: import("leaflet").Map | undefined;
    import("leaflet").then(async (L) => {
      if (!alive || !element.current) return;
      map = L.map(element.current, { zoomControl: true, scrollWheelZoom: false, attributionControl: true }).setView([41.65, 21.7], 8);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "Map data © OpenStreetMap, SRTM | Map style © OpenTopoMap" }).addTo(map);
      const group = L.featureGroup().addTo(map);
      const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
      await Promise.all(slugs.map(async (slug, index) => {
        const response = await fetch(`${base}/trails/${slug}.geojson`);
        if (!response.ok) return;
        const data = await response.json();
        L.geoJSON(data, { style: { color: colors[index % colors.length], weight: 4, opacity: .95 } }).bindTooltip(data.properties.name, { sticky: true }).addTo(group);
      }));
      if (group.getLayers().length) map.fitBounds(group.getBounds(), { padding: [22, 22] });
    });
    return () => { alive = false; map?.remove(); };
  }, [slugs]);
  return <div ref={element} className={`route-map ${className}`} aria-label="Interactive topographic trail map" />;
}
