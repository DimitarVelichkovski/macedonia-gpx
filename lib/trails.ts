import fs from "node:fs";
import path from "node:path";

export type Trail = {
  slug: string; name: string; status: string; region: string; mountain: string; description: string;
  physical_difficulty: string; technical_difficulty: string; water: string; access: string; parking: string;
  markings: string; hazards: string[]; recommended_seasons: string[]; review_notes: string;
  sources: { label: string; url: string }[]; distance_km: number; ascent_m: number; descent_m: number;
  elevation_min_m: number | null; elevation_max_m: number | null; finish_gap_m: number;
  route_type_suggestion: string; estimated_duration_hours?: number | null; elevationPending: boolean;
  verified_on?: string | null;
  map_preview_path: string;
};

const catalogPath = process.env.TRAIL_CATALOG_PATH
  ? path.join(process.cwd(), "release-data", "catalog.json")
  : path.join(process.cwd(), "data", "catalog.json");
const catalog = JSON.parse(fs.readFileSync(catalogPath, "utf8")) as Trail[];

export const trails = catalog;
export function getTrail(slug: string) { return trails.find((trail) => trail.slug === slug); }
