import adzinaMeta from "../data/trails/adzina-reka-gostivar/metadata.json";
import adzinaStats from "../data/trails/adzina-reka-gostivar/generated.json";
import babinMeta from "../data/trails/babin-srt/metadata.json";
import babinStats from "../data/trails/babin-srt/generated.json";
import belasicaMeta from "../data/trails/belasica-tumba/metadata.json";
import belasicaStats from "../data/trails/belasica-tumba/generated.json";
import carevMeta from "../data/trails/ponikva-carev-vrv/metadata.json";
import carevStats from "../data/trails/ponikva-carev-vrv/generated.json";
import krcinMeta from "../data/trails/krcin/metadata.json";
import krcinStats from "../data/trails/krcin/generated.json";

export type Trail = {
  slug: string; name: string; status: string; region: string; mountain: string; description: string;
  physical_difficulty: string; technical_difficulty: string; water: string; access: string; parking: string;
  markings: string; hazards: string[]; recommended_seasons: string[]; review_notes: string;
  sources: { label: string; url: string }[]; distance_km: number; ascent_m: number; descent_m: number;
  elevation_min_m: number; elevation_max_m: number; finish_gap_m: number; route_type_suggestion: string;
  elevationPending: boolean;
};

function combine(meta: unknown, stats: unknown): Trail {
  const m = meta as Omit<Trail, "distance_km" | "ascent_m" | "descent_m" | "elevation_min_m" | "elevation_max_m" | "finish_gap_m" | "route_type_suggestion" | "elevationPending">;
  const s = stats as Pick<Trail, "distance_km" | "ascent_m" | "descent_m" | "elevation_min_m" | "elevation_max_m" | "finish_gap_m" | "route_type_suggestion"> & { warnings?: string[] };
  return { ...m, ...s, elevationPending: Boolean(s.warnings?.some((warning) => warning.includes("Elevation"))) };
}

export const trails: Trail[] = [combine(adzinaMeta, adzinaStats), combine(babinMeta, babinStats), combine(belasicaMeta, belasicaStats), combine(carevMeta, carevStats), combine(krcinMeta, krcinStats)];
export function getTrail(slug: string) { return trails.find((trail) => trail.slug === slug); }
