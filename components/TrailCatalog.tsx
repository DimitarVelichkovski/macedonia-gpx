"use client";

import { useMemo, useState } from "react";
import type { Trail } from "../lib/trails";
import MiniRouteMap from "./MiniRouteMap";

export default function TrailCatalog({ trails }: { trails: Trail[] }) {
  const [query, setQuery] = useState("");
  const [level, setLevel] = useState("all");
  const [region, setRegion] = useState("all");
  const [type, setType] = useState("all");
  const [distance, setDistance] = useState("all");
  const [status, setStatus] = useState("all");
  const [sort, setSort] = useState("review");
  const hasDrafts = trails.some((trail) => trail.status !== "published");
  const regions = useMemo(
    () => Array.from(new Set(trails.map((trail) => trail.region).filter(Boolean))).sort(),
    [trails],
  );
  const visible = useMemo(() => {
    const filtered = trails.filter((trail) => {
      const haystack = `${trail.name} ${trail.region} ${trail.mountain}`.toLowerCase();
      return (
        (!query || haystack.includes(query.toLowerCase())) &&
        (level === "all" || trail.physical_difficulty === level) &&
        (region === "all" || trail.region === region) &&
        (type === "all" || trail.route_type_suggestion === type) &&
        (status === "all" || trail.status === status) &&
        (distance === "all" ||
          (distance === "short" && trail.distance_km < 10) ||
          (distance === "medium" && trail.distance_km >= 10 && trail.distance_km <= 20) ||
          (distance === "long" && trail.distance_km > 20))
      );
    });
    return filtered.sort((a, b) => {
      if (sort === "name") return a.name.localeCompare(b.name);
      if (sort === "distance") return a.distance_km - b.distance_km;
      if (sort === "ascent") return b.ascent_m - a.ascent_m;
      return Number(a.status !== "published") - Number(b.status !== "published");
    });
  }, [trails, query, level, region, type, distance, status, sort]);
  const base = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

  return <>
    <div className="section-heading">
      <div><p className="eyebrow"><span /> Explore {trails.length} routes</p><h2>Trails worth the climb.</h2></div>
      <p className="result-count">{visible.length} results</p>
    </div>
    <div className="filter-bar">
      <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search trail, mountain or region…" aria-label="Search trails" />
      {hasDrafts && <Filter value={status} set={setStatus} label="Review status" options={[["all", "All routes"], ["published", "Reviewed"], ["needs_review", "Needs review"]]} />}
      <Filter value={level} set={setLevel} label="Difficulty" options={[["all", "All levels"], ["easy", "Easy"], ["moderate", "Moderate"], ["hard", "Hard"], ["very_hard", "Very hard"]]} />
      <Filter value={distance} set={setDistance} label="Distance" options={[["all", "Any distance"], ["short", "Under 10 km"], ["medium", "10–20 km"], ["long", "Over 20 km"]]} />
      <Filter value={type} set={setType} label="Route type" options={[["all", "Any type"], ["loop", "Loop"], ["point_to_point", "Point to point"]]} />
      <Filter value={region} set={setRegion} label="Region" options={[["all", "All regions"], ...regions.map((value) => [value, value])]} />
      <Filter value={sort} set={setSort} label="Sort by" options={[["review", hasDrafts ? "Review status" : "Default order"], ["name", "Name"], ["distance", "Shortest"], ["ascent", "Most ascent"]]} />
    </div>
    <div className="trail-grid real-grid">
      {visible.map((trail, index) => <a className="trail-card" href={`${base}/trails/${trail.slug}/`} key={trail.slug}>
        <div className="mini-map">
          <MiniRouteMap slug={trail.slug} name={trail.name} />
          <i>{String(index + 1).padStart(2, "0")}</i>
          <b className={trail.status === "published" ? "reviewed" : ""}>{trail.status === "published" ? "Reviewed" : "Needs review"}</b>
        </div>
        <p className="card-region">{trail.region || "Region pending"} · {trail.mountain || "Mountain pending"}</p>
        <h3>{trail.name}</h3>
        <div className="trail-facts">
          <span>{trail.distance_km} km</span>
          <span>{trail.elevationPending ? "—" : `${trail.ascent_m} m ↑`}</span>
          <span>{trail.estimated_duration_hours ? `~${trail.estimated_duration_hours} h` : trail.technical_difficulty}</span>
        </div>
        <footer><span className="card-levels"><span className={`level ${trail.physical_difficulty}`}>{trail.physical_difficulty.replace("_", " ")}</span><span className={`technical ${trail.technical_difficulty.toLowerCase()}`}>{trail.technical_difficulty}</span></span><span>View trail →</span></footer>
      </a>)}
    </div>
  </>;
}

function Filter({ value, set, label, options }: { value: string; set: (value: string) => void; label: string; options: string[][] }) {
  return <label>{label}<select value={value} onChange={(event) => set(event.target.value)}>{options.map(([optionValue, name]) => <option key={optionValue} value={optionValue}>{name}</option>)}</select></label>;
}
