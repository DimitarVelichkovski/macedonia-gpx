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
  const [comments, history] = await Promise.all([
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
  ]);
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
    missing: approvalGaps(metadata, Boolean(row.gpx_key), Boolean(row.geojson_key), verified),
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

async function usersApi(request: Request, env: Env, actor: AdminUser, parts: string[]): Promise<Response> {
  if (!canManageUsers(actor)) return jsonResponse({ error: "Owner access required." }, 403);
  if (parts.length === 0 && request.method === "GET") {
    const result = await env.ADMIN_DB.prepare(
      "SELECT login, role, active, invited_by, created_at FROM users ORDER BY role, login COLLATE NOCASE",
    ).all<{ login: string; role: string; active: number; invited_by: string | null; created_at: string }>();
    return jsonResponse({ users: result.results ?? [] });
  }
  if (parts.length === 0 && request.method === "POST") {
    const body = await readJsonObject(request, 4 * 1024);
    const login = typeof body?.login === "string" ? body.login.trim() : "";
    if (!/^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i.test(login) ||
        login.toLowerCase() === actor.login.toLowerCase()) {
      return jsonResponse({ error: "Provide a valid reviewer GitHub username." }, 400);
    }
    const result = await env.ADMIN_DB.prepare(
      `INSERT INTO users (login, role, active, invited_by) VALUES (?, 'reviewer', 1, ?)
       ON CONFLICT(login) DO UPDATE SET active = 1, invited_by = excluded.invited_by
       WHERE users.role = 'reviewer'`,
    ).bind(login, actor.login).run();
    if (!result.success) throw new Error("Reviewer access could not be granted.");
    if (result.meta.changes !== 1) return jsonResponse({ error: "That account cannot be invited as a reviewer." }, 409);
    return jsonResponse({ ok: true }, 201);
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
