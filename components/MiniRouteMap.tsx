"use client";

import { useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";
import type { GeoJsonObject } from "geojson";

export default function MiniRouteMap({ slug, name }: { slug: string; name: string }) {
  const element = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!element.current) return;
    const container = element.current;
    const controller = new AbortController();
    let alive = true;
    let map: import("leaflet").Map | undefined;

    const load = async () => {
      const L = await import("leaflet");
      if (!alive) return;
      map = L.map(container, {
        attributionControl: true,
        zoomControl: false,
        dragging: false,
        scrollWheelZoom: false,
        doubleClickZoom: false,
        boxZoom: false,
        keyboard: false,
      }).setView([41.65, 21.7], 8);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 17,
        attribution: "© OpenStreetMap",
      }).addTo(map);

      const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
      const response = await fetch(`${base}/trails/${slug}.geojson`, { signal: controller.signal });
      if (!response.ok || !alive) return;
      const data = await response.json() as GeoJsonObject;
      const route = L.geoJSON(data, {
        style: { color: "#dfff51", weight: 4, opacity: 1 },
      }).addTo(map);
      if (route.getLayers().length) {
        map.fitBounds(route.getBounds(), { padding: [10, 10], maxZoom: 14 });
      }
      container.dataset.ready = "true";
      requestAnimationFrame(() => map?.invalidateSize(false));
    };

    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      load().catch((error) => {
        if (error instanceof DOMException && error.name === "AbortError") return;
        container.dataset.error = "true";
      });
    }, { rootMargin: "300px" });
    observer.observe(container);

    return () => {
      alive = false;
      observer.disconnect();
      controller.abort();
      map?.remove();
    };
  }, [slug]);

  return <div ref={element} className="mini-route-map" role="img" aria-label={`${name} GPX route on a map`}><span>Loading route map…</span></div>;
}
