export type AdminRole = "owner" | "reviewer";

export type AdminUser = {
  login: string;
  role: AdminRole;
};

export type TrailMetadata = {
  name: string;
  region: string;
  mountain: string;
  municipality: string;
  nearest_settlement: string;
  national_park: string;
  description: string;
  physical_difficulty: "easy" | "moderate" | "hard" | "very_hard" | "unknown";
  technical_difficulty: "T1" | "T2" | "T3" | "T4" | "T5" | "T6" | "unknown";
  winter_difficulty: "easy" | "moderate" | "hard" | "very_hard" | "unknown";
  winter_conditions: string;
  water: string;
  access: string;
  parking: string;
  markings: string;
  nearby_huts: string;
  hazards: string[];
  recommended_seasons: ("spring" | "summer" | "autumn" | "winter")[];
  review_notes: string;
  source_url: string;
  source_date: string;
  license: string;
  permission_evidence: string;
  attribution: string;
  rights_confirmed: boolean;
  sources: { label: string; url: string }[];
};

export const metadataTextLimits: Record<string, number> = {
  name: 160,
  region: 120,
  mountain: 160,
  municipality: 120,
  nearest_settlement: 120,
  national_park: 120,
  description: 6000,
  winter_conditions: 3000,
  water: 3000,
  access: 3000,
  parking: 2000,
  markings: 2000,
  nearby_huts: 2000,
  review_notes: 6000,
  source_url: 2048,
  source_date: 10,
  license: 100,
  permission_evidence: 4000,
  attribution: 1000,
};

export const editableMetadataFields = Object.keys(metadataTextLimits).concat(
  "physical_difficulty",
  "technical_difficulty",
  "winter_difficulty",
  "hazards",
  "recommended_seasons",
  "rights_confirmed",
  "sources",
);

export function jsonResponse(body: unknown, status = 200, headers?: HeadersInit): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Content-Type", "application/json; charset=utf-8");
  responseHeaders.set("Cache-Control", "private, no-store");
  responseHeaders.set("X-Content-Type-Options", "nosniff");
  responseHeaders.set("Referrer-Policy", "no-referrer");
  responseHeaders.set("X-Frame-Options", "DENY");
  return new Response(JSON.stringify(body), { status, headers: responseHeaders });
}

export function secureResponse(response: Response, noStore = true): Response {
  const headers = new Headers(response.headers);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Frame-Options", "DENY");
  headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  headers.set("Cross-Origin-Opener-Policy", "same-origin");
  headers.set("Content-Security-Policy", "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  if (noStore) headers.set("Cache-Control", "private, no-store");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function parseCookies(header: string | null): Map<string, string> {
  const values = new Map<string, string>();
  const duplicates = new Set<string>();
  for (const pair of (header ?? "").split(";")) {
    const separator = pair.indexOf("=");
    if (separator <= 0) continue;
    const name = pair.slice(0, separator).trim();
    const value = pair.slice(separator + 1).trim();
    if (values.has(name)) duplicates.add(name);
    values.set(name, value);
  }
  for (const name of duplicates) values.delete(name);
  return values;
}

export function safeEqual(left: string, right: string): boolean {
  const a = new TextEncoder().encode(left);
  const b = new TextEncoder().encode(right);
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    difference |= (a[index] ?? 0) ^ (b[index] ?? 0);
  }
  return difference === 0;
}

export function isSameOriginMutation(request: Request): boolean {
  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");
  return origin === new URL(request.url).origin && fetchSite !== "cross-site";
}

export function canManageUsers(user: AdminUser): boolean {
  return user.role === "owner";
}

export function isValidSlug(slug: string): boolean {
  return slug.length <= 100 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug);
}

export function normalizeSearch(value: string): string {
  return value.normalize("NFKC").toLocaleLowerCase("mk-MK");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function validateMetadata(value: unknown): value is TrailMetadata {
  if (!isRecord(value)) return false;
  if (Object.keys(value).some((key) => !editableMetadataFields.includes(key))) return false;
  for (const [field, maximum] of Object.entries(metadataTextLimits)) {
    const entry = value[field];
    if (typeof entry !== "string" || entry.length > maximum) return false;
  }
  if (typeof value.name !== "string" || value.name.trim().length < 2) return false;
  if (!["easy", "moderate", "hard", "very_hard", "unknown"].includes(value.physical_difficulty as string)) return false;
  if (!["T1", "T2", "T3", "T4", "T5", "T6", "unknown"].includes(value.technical_difficulty as string)) return false;
  if (!["easy", "moderate", "hard", "very_hard", "unknown"].includes(value.winter_difficulty as string)) return false;
  if (typeof value.rights_confirmed !== "boolean") return false;
  if (!Array.isArray(value.hazards) || value.hazards.length > 100 ||
      !value.hazards.every((entry) => typeof entry === "string" && entry.length <= 500)) return false;
  const seasons = ["spring", "summer", "autumn", "winter"];
  if (!Array.isArray(value.recommended_seasons) || value.recommended_seasons.length > seasons.length ||
      !value.recommended_seasons.every((entry) => seasons.includes(String(entry)))) return false;
  const sources = value.sources;
  if (!Array.isArray(sources) || sources.length > 50 ||
      !sources.every((entry: unknown) => isRecord(entry) &&
        Object.keys(entry).every((key) => key === "label" || key === "url") &&
        typeof entry.label === "string" && entry.label.trim().length > 0 && entry.label.length <= 160 &&
        typeof entry.url === "string" && entry.url.length <= 2048 && isHttpsUrl(entry.url))) return false;
  if (typeof value.source_url !== "string" || (value.source_url && !isHttpsUrl(value.source_url))) return false;
  if (typeof value.source_date !== "string") return false;
  if (value.source_date) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value.source_date)) return false;
    const parsedDate = new Date(`${value.source_date}T00:00:00.000Z`);
    if (Number.isNaN(parsedDate.valueOf()) || parsedDate.toISOString().slice(0, 10) !== value.source_date) return false;
  }
  return true;
}

export function approvalGaps(
  metadata: TrailMetadata,
  hasGpx: boolean,
  hasGeojson: boolean,
  verifiedFields: Set<string>,
  geometryWarning = false,
): string[] {
  const gaps: string[] = [];
  for (const field of ["name", "region", "mountain", "description", "physical_difficulty", "technical_difficulty", "winter_difficulty"]) {
    const value = metadata[field as keyof TrailMetadata];
    if (value === "" || value === "unknown" || !verifiedFields.has(field)) {
      gaps.push(`${field.replaceAll("_", " ")} needs field verification`);
    }
  }
  if (!hasGpx || !hasGeojson) gaps.push("private GPX and GeoJSON files are required");
  if (geometryWarning) gaps.push("GPX and GeoJSON geometry needs repair");
  if (!metadata.rights_confirmed) gaps.push("publication rights are not confirmed");
  if (!metadata.source_date || !["own work", "author consent", "CC0", "CC BY 4.0"].includes(metadata.license) ||
      !metadata.permission_evidence.trim()) {
    gaps.push("source date, supported licence and permission evidence are required");
  }
  if (metadata.license === "CC BY 4.0" && !metadata.attribution.trim()) {
    gaps.push("CC BY 4.0 attribution is required");
  }
  if (!metadata.sources.length && !["own work", "author consent"].includes(metadata.license)) {
    gaps.push("at least one trail-specific source is required");
  }
  return gaps;
}

export async function readJsonObject(request: Request, maximumBytes = 64 * 1024): Promise<Record<string, unknown> | null> {
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > maximumBytes) return null;
  if (!request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maximumBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  try {
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
}
