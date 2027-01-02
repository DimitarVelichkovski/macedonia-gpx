import {
  approvalGaps,
  canManageUsers,
  editableMetadataFields,
  isSameOriginMutation,
  isValidSlug,
  jsonResponse,
  normalizeSearch,
  readJsonObject,
  type AdminUser,
  type TrailMetadata,
  validateMetadata,
} from "../_shared.ts";
import { getSession, handleAuthRequest } from "../_shared/auth.ts";
import { isValidLegacyGpx } from "../_shared/gpx.ts";
import {
  adaptLegacyMetadata,
  legacyGeometryWarning,
  legacyReviewStatus,
} from "../_shared/legacy-import.ts";

type TrailRow = {
  id: string;
  slug: string;
  name: string;
  region: string;
  mountain: string;
  status: "needs_review" | "approved" | "rejected" | "archived";
  metadata_json: string;
  gpx_key: string | null;
  geojson_key: string | null;
  revision: number;
  updated_at: string;
};

type FieldReviewRow = {
  field_name: string;
  status: "verified" | "needs_review";
  sources_json: string;
  note: string;
  reviewer_login: string;
  revision: number;
  value_json: string;
  updated_at: string;
};

const importFileSpecs = [
  { field: "metadata", key: "source/metadata.json", contentType: "application/json", required: true, maxBytes: 2 * 1024 * 1024 },
  { field: "generated", key: "source/generated.json", contentType: "application/json", required: true, maxBytes: 2 * 1024 * 1024 },
  { field: "gpx", key: "route.gpx", contentType: "application/gpx+xml", required: true, maxBytes: 10 * 1024 * 1024 },
  { field: "geojson", key: "route.geojson", contentType: "application/geo+json", required: true, maxBytes: 10 * 1024 * 1024 },
  { field: "originalDraft", key: "source/original-draft.json", contentType: "application/json", required: false, maxBytes: 2 * 1024 * 1024 },
  { field: "fieldReview", key: "source/field-review.json", contentType: "application/json", required: false, maxBytes: 2 * 1024 * 1024 },
  { field: "researchEvidence", key: "source/research-evidence.json", contentType: "application/json", required: false, maxBytes: 2 * 1024 * 1024 },
  { field: "reviewNotes", key: "source/REVIEW.md", contentType: "text/markdown", required: false, maxBytes: 2 * 1024 * 1024 },
  { field: "suggestions", key: "source/suggestions.json", contentType: "application/json", required: false, maxBytes: 2 * 1024 * 1024 },
  { field: "originalGeojson", key: "source/original-route.geojson", contentType: "application/geo+json", required: false, maxBytes: 10 * 1024 * 1024 },
] as const;

const libraryAssetSpecs = [
  { field: "importReport", filename: "IMPORT_REPORT.md", key: "private/library-source/IMPORT_REPORT.md", contentType: "text/markdown", maxBytes: 2 * 1024 * 1024 },
  { field: "reviewIndex", filename: "REVIEW_INDEX.md", key: "private/library-source/REVIEW_INDEX.md", contentType: "text/markdown", maxBytes: 2 * 1024 * 1024 },
  { field: "importReportJson", filename: "import-report.json", key: "private/library-source/import-report.json", contentType: "application/json", maxBytes: 2 * 1024 * 1024 },
  { field: "reviewIndexCsv", filename: "review-index.csv", key: "private/library-source/review-index.csv", contentType: "text/csv", maxBytes: 2 * 1024 * 1024 },
] as const;
const libraryManifestKey = "private/library-source/manifest.json";

type ImportFileField = typeof importFileSpecs[number]["field"];
type LibraryAssetField = typeof libraryAssetSpecs[number]["field"];
type ImportAsset = {
  field: ImportFileField;
  key: string;
  contentType: string;
  bytes: ArrayBuffer;
  sha256: ArrayBuffer;
  sha256Hex: string;
};

const legacySourceSpecs = [
  { filename: "REVIEW.md", key: "source/REVIEW.md", contentType: "text/markdown; charset=utf-8" },
  { filename: "suggestions.json", key: "source/suggestions.json", contentType: "application/json; charset=utf-8" },
  { filename: "route.geojson", key: "source/original-route.geojson", contentType: "application/geo+json; charset=utf-8" },
] as const;

const validStatuses = new Set(["needs_review", "approved", "rejected", "archived"]);
const validFields = new Set(editableMetadataFields);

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

function decodeSegment(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function notFound(): Response {
  return jsonResponse({ error: "Not found." }, 404);
}

function conflict(): Response {
  return jsonResponse({ error: "This trail changed in another session. Reload it before saving." }, 409);
}

function changed(result: D1Result): boolean {
  return result.success && result.meta.changes === 1;
}

function requiredRevision(value: unknown): number | null {
  return Number.isSafeInteger(value) && Number(value) > 0 ? Number(value) : null;
}

function isOpaqueId(value: string): boolean {
  return /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(value);
}

async function trailRow(env: Env, id: string): Promise<TrailRow | null> {
  return env.ADMIN_DB.prepare(
    `SELECT id, slug, name, region, mountain, status, metadata_json, gpx_key, geojson_key, revision, updated_at
       FROM trails WHERE id = ?`,
  ).bind(id).first<TrailRow>();
}

async function fieldReviews(env: Env, id: string): Promise<FieldReviewRow[]> {
  const result = await env.ADMIN_DB.prepare(
    `SELECT field_name, status, sources_json, note, reviewer_login, revision, value_json, updated_at
       FROM field_reviews WHERE trail_id = ? ORDER BY field_name`,
  ).bind(id).all<FieldReviewRow>();
  return result.results ?? [];
}

function currentVerifiedFields(metadata: TrailMetadata, reviews: FieldReviewRow[]): Set<string> {
  return new Set(reviews.filter((review) =>
    review.status === "verified" &&
    validFields.has(review.field_name) &&
    review.value_json === JSON.stringify(metadata[review.field_name as keyof TrailMetadata]),
  ).map((review) => review.field_name));
}

async function trailDetail(env: Env, row: TrailRow): Promise<Record<string, unknown>> {
  const metadata: unknown = JSON.parse(row.metadata_json);
  if (!validateMetadata(metadata)) throw new Error("Stored trail metadata does not match the admin schema.");
  const reviews = await fieldReviews(env, row.id);
  const verified = currentVerifiedFields(metadata, reviews);
  const [comments, history, warning] = await Promise.all([
    env.ADMIN_DB.prepare(
      `SELECT id, author_login, body, created_at FROM comments
        WHERE trail_id = ? ORDER BY id DESC LIMIT 100`,
    ).bind(row.id).all<{ id: number; author_login: string; body: string; created_at: string }>(),
    env.ADMIN_DB.prepare(
      `SELECT id, revision, actor_login, action, before_json, after_json, note, created_at
         FROM trail_history WHERE trail_id = ? ORDER BY id DESC LIMIT 100`,
    ).bind(row.id).all<{
      id: number; revision: number; actor_login: string; action: string;
      before_json: string | null; after_json: string | null; note: string; created_at: string;
    }>(),
    env.ADMIN_DB.prepare(
      `SELECT EXISTS (
         SELECT 1 FROM trail_history
          WHERE trail_id = ? AND action = 'legacy_geometry_warning'
       ) AS geometry_warning`,
    ).bind(row.id).first<{ geometry_warning: number }>(),
  ]);
  const geometryWarning = Boolean(warning?.geometry_warning);
  return {
    id: row.id,
    slug: row.slug,
    status: row.status,
    revision: row.revision,
    updated_at: row.updated_at,
    metadata,
    fields: reviews.map((review) => ({
      field_name: review.field_name,
      status: review.status,
      sources: JSON.parse(review.sources_json) as { label: string; url: string }[],
      note: review.note,
      reviewer_login: review.reviewer_login,
      revision: review.revision,
      current: review.value_json === JSON.stringify(metadata[review.field_name as keyof TrailMetadata]),
      updated_at: review.updated_at,
    })),
    missing: approvalGaps(metadata, Boolean(row.gpx_key), Boolean(row.geojson_key), verified, geometryWarning),
    geometry_warning: geometryWarning,
    files: { gpx: Boolean(row.gpx_key), geojson: Boolean(row.geojson_key) },
    comments: (comments.results ?? []).reverse(),
    history: (history.results ?? []).reverse(),
  };
}

async function listTrails(request: Request, env: Env): Promise<Response> {
  const body = request.method === "POST" ? await readJsonObject(request, 8 * 1024) : {};
  if (!body) return jsonResponse({ error: "Invalid trail search request." }, 400);
  const term = typeof body.q === "string" ? body.q.trim().slice(0, 100) : "";
  const status = typeof body.status === "string" ? body.status : "all";
  const sort = typeof body.sort === "string" ? body.sort : "name";
  const direction = body.direction === "desc" ? "DESC" : "ASC";
  if (status !== "all" && !validStatuses.has(status)) return jsonResponse({ error: "Invalid status filter." }, 400);
  if (!["name", "updated", "status"].includes(sort)) return jsonResponse({ error: "Invalid sort order." }, 400);
  const limitValue = Number(body.limit ?? 50);
  const offsetValue = Number(body.offset ?? 0);
  const limit = Number.isSafeInteger(limitValue) ? Math.min(100, Math.max(1, limitValue)) : 50;
  const offset = Number.isSafeInteger(offsetValue) ? Math.min(100000, Math.max(0, offsetValue)) : 0;
  const where: string[] = [];
  const values: string[] = [];
  if (status !== "all") {
    where.push("status = ?");
    values.push(status);
  }
  if (term) {
    where.push("instr(search_key, ?) > 0");
    values.push(normalizeSearch(term));
  }
  const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const sortColumn = sort === "updated" ? "updated_at" : sort;
  const [rows, count] = await Promise.all([
    env.ADMIN_DB.prepare(
      `SELECT id, slug, name, region, mountain, status, revision, updated_at,
              gpx_key IS NOT NULL AS has_gpx, geojson_key IS NOT NULL AS has_geojson
         FROM trails ${clause} ORDER BY ${sortColumn} ${direction}, slug ASC LIMIT ? OFFSET ?`,
    ).bind(...values, limit, offset).all<{
      id: string; slug: string; name: string; region: string; mountain: string; status: string;
      revision: number; updated_at: string; has_gpx: number; has_geojson: number;
    }>(),
    env.ADMIN_DB.prepare(`SELECT COUNT(*) AS total FROM trails ${clause}`).bind(...values).first<{ total: number }>(),
  ]);
  return jsonResponse({ trails: rows.results ?? [], total: count?.total ?? 0, limit, offset });
}

async function createTrail(request: Request, env: Env, actor: AdminUser): Promise<Response> {
  const body = await readJsonObject(request);
  if (!body || typeof body.slug !== "string" || !isValidSlug(body.slug) ||
      typeof body.metadata !== "object" || body.metadata === null || !validateMetadata(body.metadata)) {
    return jsonResponse({ error: "Provide a valid slug and complete trail metadata." }, 400);
  }
  const metadata = body.metadata;
  const id = crypto.randomUUID();
  try {
    await env.ADMIN_DB.prepare(
      `INSERT INTO trails (id, slug, name, region, mountain, search_key, status, metadata_json, updated_by)
       VALUES (?, ?, ?, ?, ?, ?, 'needs_review', ?, ?)`,
    ).bind(
      id,
      body.slug,
      metadata.name,
      metadata.region,
      metadata.mountain,
      normalizeSearch(`${metadata.name} ${body.slug} ${metadata.region} ${metadata.mountain}`),
      JSON.stringify(metadata),
      actor.login,
    ).run();
    await env.ADMIN_DB.prepare(
      `INSERT INTO trail_history (trail_id, revision, actor_login, action, after_json)
       VALUES (?, 1, ?, 'trail_created', ?)`,
    ).bind(id, actor.login, JSON.stringify({ status: "needs_review", metadata })).run();
  } catch (error) {
    if (error instanceof Error && /unique|constraint/i.test(error.message)) {
      return jsonResponse({ error: "A trail with this slug already exists." }, 409);
    }
    throw error;
  }
  const row = await trailRow(env, id);
  if (!row) throw new Error("Created trail could not be loaded.");
  return jsonResponse({ trail: await trailDetail(env, row) }, 201);
}

function bytesToHex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function findImportedTrail(env: Env, slug: string): Promise<{
  id: string;
  status: string;
  gpx_key: string | null;
  geojson_key: string | null;
  import_note: string | null;
  imported: number;
} | null> {
  return env.ADMIN_DB.prepare(
    `SELECT t.id, t.status, t.gpx_key, t.geojson_key,
            (SELECT note FROM trail_history
              WHERE trail_id = t.id AND action = 'legacy_import_started'
              ORDER BY id LIMIT 1) AS import_note,
            EXISTS (
              SELECT 1 FROM trail_history
               WHERE trail_id = t.id AND action = 'legacy_imported'
            ) AS imported
       FROM trails AS t WHERE t.slug = ?`,
  ).bind(slug).first<{
    id: string;
    status: string;
    gpx_key: string | null;
    geojson_key: string | null;
    import_note: string | null;
    imported: number;
  }>();
}

async function importStatus(request: Request, env: Env): Promise<Response> {
  if (request.method === "GET") {
    const counts = await env.ADMIN_DB.prepare(
      `SELECT
         SUM(CASE WHEN EXISTS (
           SELECT 1 FROM trail_history h
            WHERE h.trail_id = t.id AND h.action = 'legacy_imported'
         ) THEN 1 ELSE 0 END) AS imported,
         SUM(CASE WHEN EXISTS (
           SELECT 1 FROM trail_history h
            WHERE h.trail_id = t.id AND h.action = 'legacy_import_started'
         ) AND NOT EXISTS (
           SELECT 1 FROM trail_history h
            WHERE h.trail_id = t.id AND h.action = 'legacy_imported'
         ) THEN 1 ELSE 0 END) AS resumable
       FROM trails AS t`,
    ).first<{ imported: number; resumable: number }>();
    return jsonResponse({ imported: counts?.imported ?? 0, resumable: counts?.resumable ?? 0 });
  }
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);
  const body = await readJsonObject(request, 16 * 1024);
  if (!body || !Array.isArray(body.slugs) || body.slugs.length > 20 ||
      !body.slugs.every((slug) => typeof slug === "string" && isValidSlug(slug))) {
    return jsonResponse({ error: "Provide up to 20 valid trail slugs." }, 400);
  }
  const slugs = [...new Set(body.slugs as string[])];
  if (!slugs.length) return jsonResponse({ trails: [] });
  const rows = await env.ADMIN_DB.prepare(
    `SELECT t.slug, t.gpx_key, t.geojson_key,
            (SELECT note FROM trail_history
              WHERE trail_id = t.id AND action = 'legacy_import_started'
              ORDER BY id LIMIT 1) AS import_note,
            EXISTS (
              SELECT 1 FROM trail_history h
               WHERE h.trail_id = t.id AND h.action = 'legacy_imported'
            ) AS imported
       FROM trails AS t WHERE t.slug IN (${slugs.map(() => "?").join(",")})`,
  ).bind(...slugs).all<{
    slug: string; gpx_key: string | null; geojson_key: string | null; import_note: string | null; imported: number;
  }>();
  const bySlug = new Map((rows.results ?? []).map((row) => [row.slug, row]));
  return jsonResponse({
    trails: slugs.map((slug) => {
      const row = bySlug.get(slug);
      if (!row) return { slug, status: "new" };
      if (!row.import_note) return { slug, status: "conflict" };
      if (row.imported && row.gpx_key && row.geojson_key) return { slug, status: "imported" };
      return { slug, status: "resumable" };
    }),
  });
}

async function importLegacyTrail(request: Request, env: Env, actor: AdminUser): Promise<Response> {
  if (!env.PRIVATE_TRAILS_R2) {
    return jsonResponse({ error: "Private route storage is not enabled." }, 503);
  }
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > 20 * 1024 * 1024) {
    return jsonResponse({ error: "A trail import bundle must be smaller than 20 MiB." }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: "The trail import must be valid multipart form data." }, 400);
  }
  const assets: ImportAsset[] = [];
  let totalBytes = 0;
  for (const spec of importFileSpecs) {
    const value = form.get(spec.field);
    if (value === null && !spec.required) continue;
    if (form.getAll(spec.field).length !== 1 || !(value instanceof File) ||
        value.size < 1 || value.size > spec.maxBytes) {
      return jsonResponse({ error: `Invalid or oversized ${spec.field} file.` }, 400);
    }
    totalBytes += value.size;
    if (totalBytes > 20 * 1024 * 1024) {
      return jsonResponse({ error: "A trail import bundle must be smaller than 20 MiB." }, 413);
    }
    const bytes = await value.arrayBuffer();
    const sha256 = await crypto.subtle.digest("SHA-256", bytes);
    assets.push({
      field: spec.field,
      key: spec.key,
      contentType: spec.contentType,
      bytes,
      sha256,
      sha256Hex: bytesToHex(sha256),
    });
  }

  const asset = (field: ImportFileField) => assets.find((item) => item.field === field);
  const metadataAsset = asset("metadata");
  const generatedAsset = asset("generated");
  const gpxAsset = asset("gpx");
  const geojsonAsset = asset("geojson");
  if (!metadataAsset || !generatedAsset || !gpxAsset || !geojsonAsset) {
    return jsonResponse({ error: "Metadata, generated data, GPX, and GeoJSON are required." }, 400);
  }

  let legacyMetadata: unknown;
  let generated: unknown;
  let geojson: unknown;
  let gpxText: string;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  try {
    legacyMetadata = JSON.parse(decoder.decode(metadataAsset.bytes));
    generated = JSON.parse(decoder.decode(generatedAsset.bytes));
    geojson = JSON.parse(decoder.decode(geojsonAsset.bytes));
    for (const item of assets) {
      if (item.contentType === "application/json" && item.field !== "metadata" &&
          item.field !== "generated" && item.field !== "geojson") {
        JSON.parse(decoder.decode(item.bytes));
      } else if (item.field === "originalGeojson") {
        JSON.parse(decoder.decode(item.bytes));
      } else if (item.field === "reviewNotes") {
        decoder.decode(item.bytes);
      }
    }
    gpxText = decoder.decode(gpxAsset.bytes);
  } catch {
    return jsonResponse({ error: "A source file is malformed or not valid UTF-8." }, 400);
  }
  if (!isRecord(legacyMetadata) || typeof legacyMetadata.slug !== "string" ||
      !isValidSlug(legacyMetadata.slug) || !isRecord(generated)) {
    return jsonResponse({ error: "The source metadata, generated data, or route geometry is invalid." }, 400);
  }
  const metadata = adaptLegacyMetadata(legacyMetadata);
  if (!metadata) {
    return jsonResponse({ error: "Legacy metadata exceeds the supported editor schema." }, 422);
  }
  const geometryWarning = legacyGeometryWarning(geojson);
  if (geometryWarning === null) {
    return jsonResponse({ error: "The route GeoJSON is not a supported line geometry." }, 400);
  }
  if (!isValidLegacyGpx(gpxText)) {
    return jsonResponse({ error: "The GPX file must contain valid XML and at least one usable route segment." }, 400);
  }

  const fingerprintParts = assets
    .map(({ field, sha256Hex, bytes }) => [field, sha256Hex, bytes.byteLength])
    .sort(([left], [right]) => String(left).localeCompare(String(right)));
  const fingerprint = bytesToHex(await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(fingerprintParts)),
  ));
  const slug = legacyMetadata.slug;
  let existing = await findImportedTrail(env, slug);
  if (existing && (!existing.import_note || existing.import_note !== `sha256:${fingerprint}`)) {
    return jsonResponse({ error: "A different trail or source version already uses this slug; no data was overwritten." }, 409);
  }

  let trailId = existing?.id;
  if (!trailId) {
    trailId = crypto.randomUUID();
    const status = legacyReviewStatus(legacyMetadata.status);
    try {
      await env.ADMIN_DB.batch([
        env.ADMIN_DB.prepare(
          `INSERT INTO trails (id, slug, name, region, mountain, search_key, status, metadata_json, updated_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).bind(
          trailId,
          slug,
          metadata.name,
          metadata.region,
          metadata.mountain,
          normalizeSearch(`${metadata.name} ${slug} ${metadata.region} ${metadata.mountain}`),
          status,
          JSON.stringify(metadata),
          actor.login,
        ),
        env.ADMIN_DB.prepare(
          `INSERT INTO trail_history (trail_id, revision, actor_login, action, after_json, note)
           VALUES (?, 1, ?, 'legacy_import_started', ?, ?)`,
        ).bind(
          trailId,
          actor.login,
          JSON.stringify({
            source_status: legacyMetadata.status ?? "needs_review",
            asset_count: assets.length,
            source_files: assets.map((item) => item.key),
            geometry_warning: geometryWarning,
          }),
          `sha256:${fingerprint}`,
        ),
      ]);
    } catch (error) {
      if (!(error instanceof Error) || !/unique|constraint/i.test(error.message)) throw error;
      existing = await findImportedTrail(env, slug);
      if (!existing || existing.import_note !== `sha256:${fingerprint}`) {
        return jsonResponse({ error: "A different trail or source version already uses this slug." }, 409);
      }
      trailId = existing.id;
    }
  }

  const objectKeys = new Map<ImportFileField, string>();
  for (const item of assets) {
    const key = `private/${trailId}/${item.key}`;
    objectKeys.set(item.field, key);
    const current = await env.PRIVATE_TRAILS_R2.head(key);
    if (current?.size === item.bytes.byteLength && current.customMetadata?.sha256 === item.sha256Hex) continue;
    const stored = await env.PRIVATE_TRAILS_R2.put(key, item.bytes, {
      sha256: item.sha256,
      customMetadata: { sha256: item.sha256Hex, import_fingerprint: fingerprint },
      httpMetadata: { contentType: item.contentType },
    });
    if (stored.size !== item.bytes.byteLength) {
      throw new Error("R2 reported a stored object size different from the source.");
    }
    const verified = await env.PRIVATE_TRAILS_R2.head(key);
    if (!verified || verified.size !== item.bytes.byteLength ||
        verified.customMetadata?.sha256 !== item.sha256Hex) {
      throw new Error("R2 object integrity verification failed.");
    }
  }

  const gpxKey = objectKeys.get("gpx");
  const geojsonKey = objectKeys.get("geojson");
  if (!gpxKey || !geojsonKey) throw new Error("Imported route keys are incomplete.");
  const update = await env.ADMIN_DB.prepare(
    `UPDATE trails
        SET gpx_key = ?, geojson_key = ?, revision = revision + 1,
            updated_by = ?, change_reason = 'Legacy library import',
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND gpx_key IS NULL AND geojson_key IS NULL`,
  ).bind(gpxKey, geojsonKey, actor.login, trailId).run();
  if (!changed(update)) {
    const row = await trailRow(env, trailId);
    if (!row || row.gpx_key !== gpxKey || row.geojson_key !== geojsonKey) return conflict();
  }
  await env.ADMIN_DB.prepare(
    `INSERT INTO trail_history (trail_id, revision, actor_login, action, after_json, note)
     SELECT id, revision, ?, 'legacy_imported', ?, ?
       FROM trails
      WHERE id = ? AND gpx_key = ? AND geojson_key = ?
        AND NOT EXISTS (
          SELECT 1 FROM trail_history
           WHERE trail_id = ? AND action = 'legacy_imported'
        )`,
  ).bind(
    actor.login,
    JSON.stringify({
      asset_count: assets.length,
      total_bytes: totalBytes,
      source_files: assets.map((item) => item.key),
      geometry_warning: geometryWarning,
    }),
    `sha256:${fingerprint}`,
    trailId,
    gpxKey,
    geojsonKey,
    trailId,
  ).run();
  if (geometryWarning) {
    await env.ADMIN_DB.prepare(
      `INSERT INTO trail_history (trail_id, revision, actor_login, action, note)
       SELECT id, revision, ?, 'legacy_geometry_warning', ?
         FROM trails
        WHERE id = ? AND NOT EXISTS (
          SELECT 1 FROM trail_history
           WHERE trail_id = ? AND action = 'legacy_geometry_warning'
        )`,
    ).bind(actor.login, "Source GeoJSON has a short line; route repair is required before approval.", trailId, trailId).run();
  }
  return jsonResponse({ ok: true, imported: !existing, trail_id: trailId });
}

async function importLibraryAssets(request: Request, env: Env): Promise<Response> {
  const bucket = env.PRIVATE_TRAILS_R2;
  if (!bucket) return jsonResponse({ error: "Private route storage is not enabled." }, 503);
  const contentLength = Number(request.headers.get("Content-Length"));
  if (Number.isFinite(contentLength) && contentLength > 20 * 1024 * 1024) {
    return jsonResponse({ error: "The private library files exceed the 20 MiB request limit." }, 413);
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: "The private library files must use valid multipart form data." }, 400);
  }
  const assets: {
    field: LibraryAssetField;
    filename: string;
    key: string;
    contentType: string;
    bytes: ArrayBuffer;
    sha256: ArrayBuffer;
    sha256Hex: string;
  }[] = [];
  let totalBytes = 0;
  for (const spec of libraryAssetSpecs) {
    const value = form.get(spec.field);
    if (form.getAll(spec.field).length !== 1 || !(value instanceof File) ||
        value.name !== spec.filename || value.size < 1 || value.size > spec.maxBytes) {
      return jsonResponse({ error: `Invalid or missing private library file: ${spec.filename}.` }, 400);
    }
    totalBytes += value.size;
    if (totalBytes > 20 * 1024 * 1024) {
      return jsonResponse({ error: "The private library files exceed the 20 MiB request limit." }, 413);
    }
    const bytes = await value.arrayBuffer();
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (spec.contentType === "application/json") JSON.parse(text);
    } catch {
      return jsonResponse({ error: `Invalid text or JSON in ${spec.filename}.` }, 400);
    }
    const sha256 = await crypto.subtle.digest("SHA-256", bytes);
    assets.push({
      field: spec.field,
      filename: spec.filename,
      key: spec.key,
      contentType: spec.contentType,
      bytes,
      sha256,
      sha256Hex: bytesToHex(sha256),
    });
  }
  const fingerprintParts = assets
    .map(({ field, sha256Hex, bytes }) => [field, sha256Hex, bytes.byteLength])
    .sort(([left], [right]) => String(left).localeCompare(String(right)));
  const fingerprint = bytesToHex(await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(fingerprintParts)),
  ));
  const existingManifest = await bucket.head(libraryManifestKey);
  if (existingManifest && existingManifest.customMetadata?.import_fingerprint !== fingerprint) {
    return jsonResponse({ error: "A different private library source set was already imported; nothing was overwritten." }, 409);
  }

  for (const item of assets) {
    const current = await bucket.head(item.key);
    if (current && (current.size !== item.bytes.byteLength || current.customMetadata?.sha256 !== item.sha256Hex)) {
      return jsonResponse({ error: `A different source file already occupies the private key for ${item.filename}.` }, 409);
    }
    if (!current) {
      const stored = await bucket.put(item.key, item.bytes, {
        sha256: item.sha256,
        customMetadata: { sha256: item.sha256Hex, import_fingerprint: fingerprint },
        httpMetadata: { contentType: item.contentType },
      });
      if (stored.size !== item.bytes.byteLength) {
        throw new Error("R2 reported a stored private library file size different from the source.");
      }
    }
    const verified = await bucket.head(item.key);
    if (!verified || verified.size !== item.bytes.byteLength ||
        verified.customMetadata?.sha256 !== item.sha256Hex) {
      throw new Error("Private library file integrity verification failed.");
    }
  }

  const manifestText = JSON.stringify({
    version: 1,
    import_fingerprint: fingerprint,
    files: assets.map(({ filename, key, sha256Hex, bytes }) => ({
      filename,
      key,
      sha256: sha256Hex,
      size: bytes.byteLength,
    })),
  });
  const manifestBytes = new TextEncoder().encode(manifestText);
  const manifestHash = await crypto.subtle.digest("SHA-256", manifestBytes);
  if (!existingManifest) {
    const stored = await bucket.put(libraryManifestKey, manifestBytes, {
      sha256: manifestHash,
      customMetadata: {
        sha256: bytesToHex(manifestHash),
        import_fingerprint: fingerprint,
      },
      httpMetadata: { contentType: "application/json" },
    });
    if (stored.size !== manifestBytes.byteLength) {
      throw new Error("R2 reported a private library manifest size different from the source.");
    }
  }
  const verifiedManifest = await bucket.head(libraryManifestKey);
  if (!verifiedManifest || verifiedManifest.customMetadata?.import_fingerprint !== fingerprint ||
      verifiedManifest.customMetadata?.sha256 !== bytesToHex(manifestHash)) {
    throw new Error("Private library manifest integrity verification failed.");
  }
  return jsonResponse({
    ok: true,
    imported: !existingManifest,
    files: assets.map(({ filename, bytes }) => ({ filename, size: bytes.byteLength })),
  });
}

async function libraryImportStatus(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET") return jsonResponse({ error: "Method not allowed." }, 405);
  const bucket = env.PRIVATE_TRAILS_R2;
  if (!bucket) return jsonResponse({ error: "Private route storage is not enabled." }, 503);
  const [manifest, files] = await Promise.all([
    bucket.head(libraryManifestKey),
    Promise.all(libraryAssetSpecs.map(async (spec) => {
      const object = await bucket.head(spec.key);
      return object ? { filename: spec.filename, size: object.size } : null;
    })),
  ]);
  const present = files.filter((file) => file !== null);
  return jsonResponse({
    imported: Boolean(manifest && present.length === libraryAssetSpecs.length),
    resumable: present.length > 0,
    files: present,
  });
}

async function privateLibrarySource(request: Request, env: Env, filename: string): Promise<Response> {
  if (request.method !== "GET") return notFound();
  const bucket = env.PRIVATE_TRAILS_R2;
  if (!bucket) return jsonResponse({ error: "Private route storage is not enabled." }, 503);
  const source = libraryAssetSpecs.find((spec) => spec.filename === filename);
  if (!source) return notFound();
  const object = await bucket.get(source.key);
  if (!object) return notFound();
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": source.contentType,
    "Content-Disposition": `attachment; filename="${source.filename}"`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  });
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

async function saveTrail(request: Request, env: Env, actor: AdminUser, row: TrailRow): Promise<Response> {
  const body = await readJsonObject(request);
  const revision = requiredRevision(body?.revision);
  if (!body || revision === null || !validateMetadata(body.metadata)) {
    return jsonResponse({ error: "Provide a valid revision and trail metadata." }, 400);
  }
  if (row.status === "archived") return jsonResponse({ error: "Restore this trail before editing." }, 409);
  const metadata = body.metadata;
  const status = ["approved", "rejected"].includes(row.status) ? "needs_review" : row.status;
  const result = await env.ADMIN_DB.prepare(
    `UPDATE trails
        SET name = ?, region = ?, mountain = ?, search_key = ?, status = ?, metadata_json = ?,
            revision = revision + 1, updated_by = ?, change_reason = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND revision = ?`,
  ).bind(
    metadata.name,
    metadata.region,
    metadata.mountain,
    normalizeSearch(`${metadata.name} ${row.slug} ${metadata.region} ${metadata.mountain}`),
    status,
    JSON.stringify(metadata),
    actor.login,
    typeof body.note === "string" ? body.note.slice(0, 500) : "",
    row.id,
    revision,
  ).run();
  if (!changed(result)) return conflict();
  const updated = await trailRow(env, row.id);
  if (!updated) throw new Error("Updated trail could not be loaded.");
  return jsonResponse({ trail: await trailDetail(env, updated) });
}

async function changeTrailStatus(request: Request, env: Env, actor: AdminUser, row: TrailRow, action: string): Promise<Response> {
  const body = await readJsonObject(request);
  const revision = requiredRevision(body?.revision);
  if (!body || revision === null) return jsonResponse({ error: "A valid revision is required." }, 400);
  const transitions: Record<string, TrailRow["status"]> = {
    approve: "approved",
    reject: "rejected",
    archive: "archived",
    restore: "needs_review",
  };
  const nextStatus = transitions[action];
  if (!nextStatus) return notFound();
  if (action === "restore" && row.status !== "archived") return jsonResponse({ error: "Only archived trails can be restored." }, 409);
  if (action === "archive" && row.status === "archived") return jsonResponse({ error: "Trail is already archived." }, 409);
  if (action === "approve" && !["needs_review", "rejected"].includes(row.status)) {
    return jsonResponse({ error: "Only trails in review or rejected trails can be approved." }, 409);
  }
  if (action === "reject" && row.status === "archived") {
    return jsonResponse({ error: "Restore this trail before rejecting it." }, 409);
  }
  if (action === "approve") {
    const detail = await trailDetail(env, row);
    const missing = detail.missing as string[];
    if (missing.length) return jsonResponse({ error: "Complete the review checklist before approval.", missing }, 422);
  }
  const note = typeof body.note === "string" ? body.note.trim().slice(0, 500) : "";
  if (action === "reject" && !note) return jsonResponse({ error: "Add a reason when rejecting a trail." }, 400);
  const result = await env.ADMIN_DB.prepare(
    `UPDATE trails
        SET status = ?, revision = revision + 1, updated_by = ?, change_reason = ?,
            updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE id = ? AND revision = ?`,
  ).bind(nextStatus, actor.login, note, row.id, revision).run();
  if (!changed(result)) return conflict();
  const updated = await trailRow(env, row.id);
  if (!updated) throw new Error("Updated trail could not be loaded.");
  return jsonResponse({ trail: await trailDetail(env, updated) });
}

async function saveFieldReview(request: Request, env: Env, actor: AdminUser, row: TrailRow, field: string): Promise<Response> {
  if (!validFields.has(field)) return notFound();
  const body = await readJsonObject(request);
  if (!body || !["verified", "needs_review"].includes(String(body.status)) ||
      !Number.isSafeInteger(body.revision) || Number(body.revision) < 0 ||
      typeof body.note !== "string" || body.note.length > 2000 ||
      !Array.isArray(body.sources) || body.sources.length > 10) {
    return jsonResponse({ error: "Provide a valid field review." }, 400);
  }
  if (body.sources.some((source) => !isRecord(source) ||
      Object.keys(source).some((key) => key !== "label" && key !== "url") ||
      typeof source.label !== "string" || !source.label.trim() || source.label.length > 160 ||
      typeof source.url !== "string" || source.url.length > 2048 ||
      !isHttpsUrl(source.url))) {
    return jsonResponse({ error: "Field references must be labeled HTTPS URLs." }, 400);
  }
  if (row.status === "archived") return jsonResponse({ error: "Restore this trail before reviewing fields." }, 409);
  if (body.status === "verified" && !body.note.trim() && body.sources.length === 0) {
    return jsonResponse({ error: "Record a reviewer observation or at least one source." }, 400);
  }
  const metadata: unknown = JSON.parse(row.metadata_json);
  if (!validateMetadata(metadata)) throw new Error("Stored trail metadata does not match the admin schema.");
  const prior = await env.ADMIN_DB.prepare(
    "SELECT revision FROM field_reviews WHERE trail_id = ? AND field_name = ?",
  ).bind(row.id, field).first<{ revision: number }>();
  const expected = Number(body.revision);
  if ((prior?.revision ?? 0) !== expected) return conflict();
  const result = await env.ADMIN_DB.prepare(
    `INSERT INTO field_reviews
       (trail_id, field_name, status, sources_json, note, reviewer_login, revision, value_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 1, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(trail_id, field_name) DO UPDATE SET
       status = excluded.status,
       sources_json = excluded.sources_json,
       note = excluded.note,
       reviewer_login = excluded.reviewer_login,
       revision = field_reviews.revision + 1,
       value_json = excluded.value_json,
       updated_at = excluded.updated_at
     WHERE field_reviews.revision = ?`,
  ).bind(
    row.id,
    field,
    body.status,
    JSON.stringify(body.sources),
    body.note.trim(),
    actor.login,
    JSON.stringify(metadata[field as keyof TrailMetadata]),
    expected,
  ).run();
  if (!changed(result)) return conflict();
  const updated = await trailRow(env, row.id);
  if (!updated) throw new Error("Reviewed trail could not be loaded.");
  return jsonResponse({ trail: await trailDetail(env, updated) });
}

async function addComment(request: Request, env: Env, actor: AdminUser, id: string): Promise<Response> {
  const body = await readJsonObject(request, 8 * 1024);
  const text = typeof body?.body === "string" ? body.body.trim() : "";
  if (!text || text.length > 4000) return jsonResponse({ error: "Comment must contain 1–4000 characters." }, 400);
  const result = await env.ADMIN_DB.prepare(
    "INSERT INTO comments (trail_id, author_login, body) VALUES (?, ?, ?)",
  ).bind(id, actor.login, text).run();
  if (!result.success) throw new Error("Comment could not be saved.");
  const row = await trailRow(env, id);
  if (!row) return notFound();
  return jsonResponse({ trail: await trailDetail(env, row) }, 201);
}

async function trailFiles(request: Request, env: Env, id: string, kind: string): Promise<Response> {
  if (request.method !== "GET" || !["gpx", "geojson"].includes(kind)) return notFound();
  if (!env.PRIVATE_TRAILS_R2) {
    return jsonResponse({ error: "Private route storage is not enabled; owner approval is required before provisioning R2." }, 503);
  }
  const row = await trailRow(env, id);
  const key = kind === "gpx" ? row?.gpx_key : row?.geojson_key;
  if (!key) return notFound();
  const object = await env.PRIVATE_TRAILS_R2.get(key);
  if (!object) return notFound();
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": kind === "gpx" ? "application/gpx+xml; charset=utf-8" : "application/geo+json; charset=utf-8",
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Content-Disposition": kind === "gpx" ? 'attachment; filename="route.gpx"' : "inline",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  });
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

async function legacySourceFiles(
  request: Request,
  env: Env,
  id: string,
  filename?: string,
): Promise<Response> {
  if (request.method !== "GET") return notFound();
  const bucket = env.PRIVATE_TRAILS_R2;
  if (!bucket) {
    return jsonResponse({ error: "Private route storage is not enabled." }, 503);
  }
  const trail = await trailRow(env, id);
  if (!trail) return notFound();
  if (filename === undefined) {
    const sources = await Promise.all(legacySourceSpecs.map(async (source) => {
      const object = await bucket.head(`private/${id}/${source.key}`);
      return object ? { filename: source.filename, size: object.size } : null;
    }));
    return jsonResponse({ sources: sources.filter((source) => source !== null) });
  }
  const source = legacySourceSpecs.find((item) => item.filename === filename);
  if (!source) return notFound();
  const object = await bucket.get(`private/${id}/${source.key}`);
  if (!object) return notFound();
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": source.contentType,
    "Content-Disposition": `attachment; filename="${source.filename}"`,
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
  });
  headers.set("Content-Length", String(object.size));
  return new Response(object.body, { headers });
}

async function usersApi(request: Request, env: Env, actor: AdminUser, parts: string[]): Promise<Response> {
  if (!canManageUsers(actor)) return jsonResponse({ error: "Owner access required." }, 403);
  if (parts.length === 0 && request.method === "GET") {
    const result = await env.ADMIN_DB.prepare(
      "SELECT login, role, active, invited_by, created_at FROM users ORDER BY role, login COLLATE NOCASE",
    ).all<{ login: string; role: string; active: number; invited_by: string | null; created_at: string }>();
    return jsonResponse({ users: result.results ?? [] });
  }
  if (parts.length === 0 && request.method === "POST") {
    return jsonResponse({ error: "Reviewer sign-in is unavailable in owner-password mode." }, 503);
  }
  if (parts.length === 1 && request.method === "DELETE") {
    const login = decodeSegment(parts[0]);
    if (!login || login.toLowerCase() === actor.login.toLowerCase()) {
      return jsonResponse({ error: "The owner account cannot be removed." }, 400);
    }
    const result = await env.ADMIN_DB.prepare(
      "UPDATE users SET active = 0 WHERE login = ? COLLATE NOCASE AND role = 'reviewer'",
    ).bind(login).run();
    if (!result.success) throw new Error("Reviewer access could not be revoked.");
    if (result.meta.changes !== 1) return notFound();
    return jsonResponse({ ok: true });
  }
  return notFound();
}

async function progressApi(request: Request, env: Env, actor: AdminUser): Promise<Response> {
  if (request.method === "GET") {
    const progress = await env.ADMIN_DB.prepare(
      "SELECT current_trail_id, updated_at FROM review_progress WHERE reviewer_login = ?",
    ).bind(actor.login).first<{ current_trail_id: string | null; updated_at: string }>();
    return jsonResponse({ progress: progress ?? { current_trail_id: null, updated_at: null } });
  }
  if (request.method === "PUT") {
    const body = await readJsonObject(request, 4 * 1024);
    if (!body || (body.id !== null && (typeof body.id !== "string" || !isOpaqueId(body.id)))) {
      return jsonResponse({ error: "Provide a valid current trail ID or null." }, 400);
    }
    if (typeof body.id === "string") {
      const exists = await env.ADMIN_DB.prepare("SELECT 1 AS found FROM trails WHERE id = ?")
        .bind(body.id).first<{ found: number }>();
      if (!exists) return notFound();
    }
    await env.ADMIN_DB.prepare(
      `INSERT INTO review_progress (reviewer_login, current_trail_id, updated_at)
       VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
       ON CONFLICT(reviewer_login) DO UPDATE SET
         current_trail_id = excluded.current_trail_id,
         updated_at = excluded.updated_at`,
    ).bind(actor.login, body.id).run();
    return jsonResponse({ ok: true });
  }
  return jsonResponse({ error: "Method not allowed." }, 405);
}

async function adminRoutes(request: Request, env: Env, actor: AdminUser, segments: string[]): Promise<Response> {
  if (segments[0] === "users") return usersApi(request, env, actor, segments.slice(1));
  if (segments[0] === "progress" && segments.length === 1) return progressApi(request, env, actor);
  if (segments[0] === "import") {
    if (!canManageUsers(actor)) return jsonResponse({ error: "Owner access required." }, 403);
    if (segments.length === 2 && segments[1] === "status") return importStatus(request, env);
    if (segments.length === 3 && segments[1] === "library" && segments[2] === "status") {
      return libraryImportStatus(request, env);
    }
    if (segments.length === 2 && segments[1] === "library" && request.method === "POST") {
      return importLibraryAssets(request, env);
    }
    if (segments.length === 2 && segments[1] === "trail" && request.method === "POST") {
      return importLegacyTrail(request, env, actor);
    }
    return notFound();
  }
  if (segments[0] === "library-source" && segments.length === 2) {
    if (!canManageUsers(actor)) return jsonResponse({ error: "Owner access required." }, 403);
    const filename = decodeSegment(segments[1]);
    return filename ? privateLibrarySource(request, env, filename) : notFound();
  }
  if (segments[0] !== "trails") return notFound();

  if (segments.length === 1 && request.method === "GET") return listTrails(request, env);
  if (segments.length === 2 && segments[1] === "search" && request.method === "POST") return listTrails(request, env);
  if (segments.length === 1 && request.method === "POST") return createTrail(request, env, actor);
  if (segments.length < 2) return notFound();
  const id = decodeSegment(segments[1]);
  if (!id || !isOpaqueId(id)) return notFound();
  const row = await trailRow(env, id);
  if (!row) return notFound();
  if (segments.length === 2 && request.method === "GET") {
    return jsonResponse({ trail: await trailDetail(env, row) });
  }
  if (segments.length === 2 && request.method === "PUT") return saveTrail(request, env, actor, row);
  if (segments[2] === "actions" && segments.length === 4 && request.method === "POST") {
    return changeTrailStatus(request, env, actor, row, segments[3]);
  }
  if (segments[2] === "fields" && segments.length === 4 && request.method === "PUT") {
    const field = decodeSegment(segments[3]);
    return field ? saveFieldReview(request, env, actor, row, field) : notFound();
  }
  if (segments[2] === "comments" && segments.length === 3 && request.method === "POST") {
    return addComment(request, env, actor, id);
  }
  if (segments[2] === "files" && segments.length === 4) {
    return trailFiles(request, env, id, segments[3]);
  }
  if (segments[2] === "source-files" && segments.length === 3) {
    return legacySourceFiles(request, env, id);
  }
  if (segments[2] === "source-files" && segments.length === 4) {
    const filename = decodeSegment(segments[3]);
    return filename ? legacySourceFiles(request, env, id, filename) : notFound();
  }
  return notFound();
}

export async function handleAdminApi(request: Request, env: Env): Promise<Response> {
  try {
    const authResponse = await handleAuthRequest(request, env);
    if (authResponse) return authResponse;
    const path = new URL(request.url).pathname.replace(/\/+$/, "");
    if (!path.startsWith("/api/admin/")) return notFound();
    const actor = await getSession(request, env);
    if (!actor) return jsonResponse({ error: "Authentication required." }, 401);
    if (request.method !== "GET" && !isSameOriginMutation(request)) {
      return jsonResponse({ error: "Same-origin request required." }, 403);
    }
    const segments = path.slice("/api/admin/".length).split("/").filter(Boolean);
    return await adminRoutes(request, env, actor, segments);
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_api_error",
      error: error instanceof Error ? error.name : "UnknownError",
    }));
    return jsonResponse({ error: "The administration service could not complete this request." }, 500);
  }
}

export const onRequest: PagesFunction<Env> = ({ request, env }) => handleAdminApi(request, env);
