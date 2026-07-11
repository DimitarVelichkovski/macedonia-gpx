"use client";

import { useEffect, useMemo, useState } from "react";
import type { Trail } from "../lib/trails";

function buildRoutePath(coordinates: number[][]) {
  if (!coordinates.length) return "";

  const lons = coordinates.map(([lon]) => lon);
  const lats = coordinates.map(([, lat]) => lat);
  const minLon = Math.min(...lons);
  const maxLon = Math.max(...lons);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const width = maxLon - minLon || 1;
  const height = maxLat - minLat || 1;
  const margin = 6;

  const points = coordinates.map(([lon, lat], index) => {
    const x = margin + ((lon - minLon) / width) * (100 - margin * 2);
    const y = margin + ((maxLat - lat) / height) * (100 - margin * 2);
    const marker = index === 0 ? "M" : "L";
    return `${marker} ${x.toFixed(2)} ${y.toFixed(2)}`;
  });

  return points.join(" ");
}

export default function TrailCatalog({ trails }: { trails: Trail[] }) {
  const [level, setLevel] = useState("All levels");
  const [paths, setPaths] = useState<Record<string, string>>({});
  const visible = useMemo(() => trails.filter((trail) => level === "All levels" || trail.physical_difficulty === level.toLowerCase()), [level, trails]);
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

  useEffect(() => {
    let alive = true;

    async function loadPreviewPaths() {
      const nextPaths = await Promise.all(visible.map(async (trail) => {
        const response = await fetch(`${base}/trails/${trail.slug}.geojson`);
        if (!response.ok) return null;
        const data = await response.json();
        const geometry = data?.geometry;

        if (!geometry || geometry.type !== "LineString") return null;
        return { slug: trail.slug, path: buildRoutePath(geometry.coordinates) };
      }));

      if (!alive) return;
      setPaths(Object.fromEntries(nextPaths.flatMap((entry) => entry ? [[entry.slug, entry.path]] : [])));
    }

    loadPreviewPaths();
    return () => { alive = false; };
  }, [base, visible]);

  return <>
    <div className="section-heading">
      <div><p className="eyebrow"><span /> Start exploring</p><h2>Trails worth the climb.</h2></div>
      <label>Difficulty<select value={level} onChange={(event) => setLevel(event.target.value)}><option>All levels</option><option>Moderate</option><option>Hard</option></select></label>
    </div>
    <div className="trail-grid real-grid">{visible.map((trail, index) => {
      const color = colors[index % colors.length];
      return <a className="trail-card" href={`${base}/trails/${trail.slug}/`} key={trail.slug}>
        <div className="mini-map">
          {paths[trail.slug] ? <svg viewBox="0 0 100 100" aria-hidden="true"><path d={paths[trail.slug]} stroke={color} /></svg> : <span style={{ background: color }} />}
          <i>{String(index + 1).padStart(2, "0")}</i>{trail.elevationPending && <b>Elevation pending</b>}
        </div>
        <p className="card-region">{trail.region} · {trail.mountain}</p><h3>{trail.name}</h3>
        <div className="trail-facts"><span>{trail.distance_km} km</span><span>{trail.elevationPending ? "—" : `${trail.ascent_m} m ↑`}</span><span>{trail.technical_difficulty}</span></div>
        <footer><span className={`level ${trail.physical_difficulty}`}>{trail.physical_difficulty}</span><span>View trail →</span></footer>
      </a>;
    })}</div>
  </>;
}

const colors = ["#dfff51", "#73d99f", "#ff9b73", "#70c9d4", "#dec477"];
