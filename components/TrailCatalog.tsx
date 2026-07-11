"use client";

import { useMemo, useState } from "react";
import type { Trail } from "../lib/trails";

export default function TrailCatalog({ trails }: { trails: Trail[] }) {
  const [level, setLevel] = useState("All levels");
  const visible = useMemo(() => trails.filter((trail) => level === "All levels" || trail.physical_difficulty === level.toLowerCase()), [level, trails]);
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
  return <>
    <div className="section-heading">
      <div><p className="eyebrow"><span /> Start exploring</p><h2>Trails worth the climb.</h2></div>
      <label>Difficulty<select value={level} onChange={(event) => setLevel(event.target.value)}><option>All levels</option><option>Moderate</option><option>Hard</option></select></label>
    </div>
    <div className="trail-grid real-grid">{visible.map((trail, index) => <a className="trail-card" href={`${base}/trails/${trail.slug}/`} key={trail.slug}>
      <div className="mini-map"><span style={{ background: colors[index % colors.length] }} /><i>{String(index + 1).padStart(2, "0")}</i>{trail.elevationPending && <b>Elevation pending</b>}</div>
      <p className="card-region">{trail.region} · {trail.mountain}</p><h3>{trail.name}</h3>
      <div className="trail-facts"><span>{trail.distance_km} km</span><span>{trail.elevationPending ? "—" : `${trail.ascent_m} m ↑`}</span><span>{trail.technical_difficulty}</span></div>
      <footer><span className={`level ${trail.physical_difficulty}`}>{trail.physical_difficulty}</span><span>View trail →</span></footer>
    </a>)}</div>
  </>;
}

const colors = ["#dfff51", "#73d99f", "#ff9b73", "#70c9d4", "#dec477"];
