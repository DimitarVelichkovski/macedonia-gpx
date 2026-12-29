import {
  validateMetadata,
  type TrailMetadata,
} from "../_shared.ts";

const hiddenSourcePrefixes = [
  "openstreetmap route start",
  "opentopomap route start",
  "openstreetmap reverse-geocoded feature",
  "wikipedia:",
  "manual web research search",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: Record<string, unknown>, key: string): string {
  const entry = value[key];
  return typeof entry === "string" ? entry : "";
}

function physicalDifficulty(value: unknown): TrailMetadata["physical_difficulty"] {
  switch (value) {
    case "easy":
    case "moderate":
    case "hard":
    case "very_hard":
      return value;
    default:
      return "unknown";
  }
}

function technicalDifficulty(value: unknown): TrailMetadata["technical_difficulty"] {
  switch (value) {
    case "T1":
    case "T2":
    case "T3":
    case "T4":
    case "T5":
    case "T6":
      return value;
    default:
      return "unknown";
  }
}

function season(value: unknown): TrailMetadata["recommended_seasons"][number] | null {
  switch (value) {
    case "spring":
    case "summer":
    case "autumn":
    case "winter":
      return value;
    default:
      return null;
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function isPosition(value: unknown): value is number[] {
  return Array.isArray(value) && value.length >= 2 && value.length <= 4 &&
    value.every((coordinate) => typeof coordinate === "number" && Number.isFinite(coordinate)) &&
    value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90;
}

export function isLegacyRouteGeoJson(value: unknown): boolean {
  if (!isRecord(value) || value.type !== "Feature" || !isRecord(value.geometry)) return false;
  const geometry = value.geometry;
  const isLine = (line: unknown): boolean =>
    Array.isArray(line) && line.length >= 2 && line.length <= 100_000 && line.every(isPosition);
  if (geometry.type === "LineString") return isLine(geometry.coordinates);
  return geometry.type === "MultiLineString" &&
    Array.isArray(geometry.coordinates) && geometry.coordinates.length > 0 &&
    geometry.coordinates.length <= 1000 && geometry.coordinates.every(isLine);
}

export function hasRepairableShortGeoJsonLine(value: unknown): boolean {
  if (!isRecord(value) || value.type !== "Feature" || !isRecord(value.geometry)) return false;
  const geometry = value.geometry;
  const lines = geometry.type === "LineString"
    ? [geometry.coordinates]
    : geometry.type === "MultiLineString" && Array.isArray(geometry.coordinates)
      ? geometry.coordinates
      : [];
  return lines.length > 0 &&
    lines.some((line) => Array.isArray(line) && line.length < 2) &&
    lines.every((line) => Array.isArray(line) && line.every(isPosition));
}

export function legacyGeometryWarning(value: unknown): boolean | null {
  if (isLegacyRouteGeoJson(value)) return false;
  return hasRepairableShortGeoJsonLine(value) ? true : null;
}

export function repairLegacyGeoJsonFromGpx(
  value: unknown,
  segments: number[][][],
): unknown | null {
  if (!isRecord(value) || !hasRepairableShortGeoJsonLine(value) ||
      segments.length === 0 || segments.length > 1000 ||
      !segments.every((line) => line.length >= 2 && line.length <= 100_000 && line.every(isPosition))) {
    return null;
  }
  return {
    ...value,
    geometry: {
      type: segments.length === 1 ? "LineString" : "MultiLineString",
      coordinates: segments.length === 1
        ? segments[0].map((position) => [...position])
        : segments.map((line) => line.map((position) => [...position])),
    },
  };
}

export function adaptLegacyMetadata(value: unknown): TrailMetadata | null {
  if (!isRecord(value)) return null;

  const rawSources = value.sources === undefined ? [] : value.sources;
  if (!Array.isArray(rawSources)) return null;
  const sources: TrailMetadata["sources"] = [];
  for (const rawSource of rawSources) {
    if (!isRecord(rawSource)) return null;
    const label = typeof rawSource.label === "string" ? rawSource.label.trim() : "";
    const url = typeof rawSource.url === "string" ? rawSource.url.trim() : "";
    if (!label || !url || !isHttpsUrl(url) ||
        hiddenSourcePrefixes.some((prefix) => label.toLowerCase().startsWith(prefix))) continue;
    if (label.length > 160 || url.length > 2048) return null;
    sources.push({ label, url });
  }
  if (sources.length > 50) return null;

  const rawHazards = value.hazards === undefined ? [] : value.hazards;
  const rawSeasons = value.recommended_seasons === undefined ? [] : value.recommended_seasons;
  if (!Array.isArray(rawHazards) || rawHazards.length > 100 || !Array.isArray(rawSeasons) || rawSeasons.length > 4) {
    return null;
  }
  const hazards: string[] = [];
  for (const entry of rawHazards) {
    if (typeof entry !== "string" || entry.length > 500) return null;
    hazards.push(entry);
  }
  const recommendedSeasons: TrailMetadata["recommended_seasons"] = [];
  for (const entry of rawSeasons) {
    const mapped = season(entry);
    if (!mapped) return null;
    recommendedSeasons.push(mapped);
  }

  const source = text(value, "source");
  const metadata: TrailMetadata = {
    name: text(value, "name"),
    region: text(value, "region"),
    mountain: text(value, "mountain"),
    municipality: text(value, "municipality"),
    nearest_settlement: text(value, "nearest_settlement"),
    national_park: text(value, "national_park"),
    description: text(value, "description"),
    physical_difficulty: physicalDifficulty(value.physical_difficulty),
    technical_difficulty: technicalDifficulty(value.technical_difficulty),
    winter_difficulty: "unknown",
    winter_conditions: text(value, "winter_conditions"),
    water: text(value, "water"),
    access: text(value, "access"),
    parking: text(value, "parking"),
    markings: text(value, "markings"),
    nearby_huts: text(value, "nearby_huts"),
    hazards,
    recommended_seasons: recommendedSeasons,
    review_notes: text(value, "review_notes"),
    source_url: isHttpsUrl(source) ? source : sources[0]?.url ?? "",
    source_date: text(value, "source_date"),
    license: text(value, "license"),
    permission_evidence: text(value, "permission_evidence"),
    attribution: text(value, "attribution"),
    rights_confirmed: value.rights_confirmed === true,
    sources,
  };
  return validateMetadata(metadata) ? metadata : null;
}

export function legacyReviewStatus(value: unknown): "needs_review" | "rejected" | "archived" {
  if (value === "archived") return "archived";
  if (value === "rejected") return "rejected";
  return "needs_review";
}
