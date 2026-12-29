"use client";

import { useEffect, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import styles from "./AdminDashboard.module.css";

type Position = [number, number, ...number[]];
type RouteGeometry =
  | { type: "LineString"; coordinates: Position[] }
  | { type: "MultiLineString"; coordinates: Position[][] };
type Metric = { distanceKm: number; ascentM: number | null; descentM: number | null; elevationRange: string };

function isPosition(value: unknown): value is Position {
  return Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= 4 &&
    value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate)) &&
    value[0] >= -180 && value[0] <= 180 &&
    value[1] >= -90 && value[1] <= 90;
}

function isGeometry(value: unknown): value is RouteGeometry {
  if (typeof value !== "object" || value === null || !("type" in value) || !("coordinates" in value)) return false;
  const geometry = value as { type: unknown; coordinates: unknown };
  if (geometry.type === "LineString") {
    return Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2 && geometry.coordinates.length <= 100000 &&
      geometry.coordinates.every(isPosition);
  }
  if (geometry.type === "MultiLineString") {
    return Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 &&
      geometry.coordinates.length <= 1000 &&
      geometry.coordinates.every((line) => Array.isArray(line) && line.length >= 2 && line.length <= 100000 && line.every(isPosition));
  }
  return false;
}

function parseRoute(value: unknown): RouteGeometry | null {
  if (isGeometry(value)) return value;
  if (typeof value === "object" && value !== null && "type" in value && value.type === "Feature" &&
      "geometry" in value && isGeometry(value.geometry)) return value.geometry;
  return null;
}

function haversine(a: Position, b: Position): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitude = radians(b[1] - a[1]);
  const longitude = radians(b[0] - a[0]);
  const value = Math.sin(latitude / 2) ** 2 +
    Math.cos(radians(a[1])) * Math.cos(radians(b[1])) * Math.sin(longitude / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(value), Math.sqrt(1 - value));
}

function routeMetrics(geometry: RouteGeometry): Metric {
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
  const elevated = lines.flatMap((line) => line.filter((point) => point.length > 2));
  let distance = 0;
  let ascent = 0;
  let descent = 0;
  let hasElevation = elevated.length > 1;
  let low = Infinity;
  let high = -Infinity;
  for (const line of lines) {
    for (let index = 0; index < line.length; index += 1) {
      const current = line[index];
      if (current.length < 3) {
        hasElevation = false;
        continue;
      }
      low = Math.min(low, current[2]);
      high = Math.max(high, current[2]);
      if (index > 0) {
        const previous = line[index - 1];
        distance += haversine(previous, current);
        if (previous.length > 2) {
          const change = current[2] - previous[2];
          if (change > 0) ascent += change;
          else descent -= change;
        }
      }
    }
  }
  return {
    distanceKm: distance / 1000,
    ascentM: hasElevation ? Math.round(ascent) : null,
    descentM: hasElevation ? Math.round(descent) : null,
    elevationRange: hasElevation ? `${Math.round(low)}–${Math.round(high)} m` : "Elevation unavailable",
  };
}

export default function AdminRouteMap({ trailId, available, geometryWarning = false }: {
  trailId: string;
  available: boolean;
  geometryWarning?: boolean;
}) {
  const mapElement = useRef<HTMLDivElement>(null);
  const canvasElement = useRef<HTMLCanvasElement>(null);
  const [geometry, setGeometry] = useState<RouteGeometry | null>(null);
  const [message, setMessage] = useState(available
    ? "Loading private route…"
    : geometryWarning
      ? "Source route geometry needs repair. Original private GPX and GeoJSON files remain available."
      : "Private GPX and GeoJSON files are not attached.");
  const [metrics, setMetrics] = useState<Metric | null>(null);

  useEffect(() => {
    let active = true;
    if (!available) return () => { active = false; };
    fetch(`/api/admin/trails/${encodeURIComponent(trailId)}/files/geojson`, {
      credentials: "same-origin",
      cache: "no-store",
    }).then(async (response) => {
      if (!response.ok) throw new Error(response.status === 503
        ? "Private file storage is not enabled. Owner approval is required."
        : "Private route geometry is unavailable.");
      const route = parseRoute(await response.json());
      if (!route) throw new Error("The stored GeoJSON is not a supported route geometry.");
      if (active) {
        setGeometry(route);
        setMetrics(routeMetrics(route));
        setMessage("");
      }
    }).catch((error: unknown) => {
      if (active) setMessage(error instanceof Error ? error.message : "The private route could not be loaded.");
    });
    return () => { active = false; };
  }, [trailId, available]);

  useEffect(() => {
    if (!geometry || !mapElement.current) return;
    let map: import("leaflet").Map | undefined;
    let active = true;
    import("leaflet").then((L) => {
      if (!active || !mapElement.current) return;
      map = L.map(mapElement.current, { preferCanvas: true, scrollWheelZoom: false });
      const route = L.geoJSON(geometry, { style: { color: "#dfff51", weight: 5, opacity: 1 } }).addTo(map);
      map.fitBounds(route.getBounds(), { padding: [24, 24] });
      window.setTimeout(() => map?.invalidateSize(), 0);
    }).catch(() => {
      if (active) setMessage("The route map could not be initialized.");
    });
    return () => {
      active = false;
      map?.remove();
    };
  }, [geometry]);

  useEffect(() => {
    const canvas = canvasElement.current;
    if (!canvas || !geometry) return;
    const context = canvas.getContext("2d");
    if (!context) return;
    const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
    const points: { distance: number; elevation: number }[] = [];
    let distance = 0;
    for (const line of lines) {
      for (let index = 0; index < line.length; index += 1) {
        const point = line[index];
        if (index > 0) distance += haversine(line[index - 1], point);
        if (point.length > 2) points.push({ distance, elevation: point[2] });
      }
    }
    let low = Infinity;
    let high = -Infinity;
    for (const point of points) {
      low = Math.min(low, point.elevation);
      high = Math.max(high, point.elevation);
    }
    context.clearRect(0, 0, canvas.width, canvas.height);
    if (points.length < 2 || !Number.isFinite(low) || high <= low) return;
    context.beginPath();
    points.forEach((point, index) => {
      const x = distance ? point.distance / distance * canvas.width : 0;
      const y = 8 + (high - point.elevation) / (high - low) * (canvas.height - 16);
      if (index === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    });
    context.strokeStyle = "#dfff51";
    context.lineWidth = 3;
    context.stroke();
  }, [geometry]);

  return <section className={styles.routePanel} aria-label="Private route map and elevation profile">
    <p className={styles.privacyNote}>Private route only · no third-party map tiles or location requests</p>
    {message && <p className={styles.inlineNotice} role="status">{message}</p>}
    {geometry && <>
      <div ref={mapElement} className={styles.privateMap} role="img" aria-label="Interactive private route map without a basemap" />
      <canvas ref={canvasElement} className={styles.profile} width={900} height={180}
        aria-label="Elevation profile by route distance" role="img" />
      {metrics && <div className={styles.metrics}>
        <span>{metrics.distanceKm.toFixed(2)} km</span>
        <span>Ascent {metrics.ascentM === null ? "—" : `${metrics.ascentM} m`}</span>
        <span>Descent {metrics.descentM === null ? "—" : `${metrics.descentM} m`}</span>
        <span>{metrics.elevationRange}</span>
      </div>}
    </>}
  </section>;
}
