import assert from "node:assert/strict";
import { test } from "node:test";
import {
  approvalGaps,
  canManageUsers,
  isSameOriginMutation,
  isValidSlug,
  parseCookies,
  readJsonObject,
  safeEqual,
  validateMetadata,
  type AdminUser,
  type TrailMetadata,
} from "../functions/_shared.ts";
import { handleAdminApi } from "../functions/api/[[path]].ts";
import { isValidLegacyGpx } from "../functions/_shared/gpx.ts";
import {
  adaptLegacyMetadata,
  hasRepairableShortGeoJsonLine,
  isLegacyRouteGeoJson,
  legacyGeometryWarning,
  legacyReviewStatus,
  repairLegacyGeoJsonFromGpx,
} from "../functions/_shared/legacy-import.ts";

const metadata: TrailMetadata = {
  name: "Sample trail",
  region: "Pelagonia",
  mountain: "Sample mountain",
  municipality: "",
  nearest_settlement: "",
  national_park: "",
  description: "A sample route.",
  physical_difficulty: "moderate",
  technical_difficulty: "T2",
  winter_difficulty: "hard",
  winter_conditions: "Snow and ice may require winter equipment.",
  water: "",
  access: "",
  parking: "",
  markings: "",
  nearby_huts: "",
  hazards: [],
  recommended_seasons: ["summer"],
  review_notes: "",
  source_url: "https://example.org/trail",
  source_date: "2026-06-01",
  license: "author consent",
  permission_evidence: "Written permission recorded privately.",
  attribution: "",
  rights_confirmed: true,
  sources: [{ label: "Trail description", url: "https://example.org/trail" }],
};

test("duplicate cookies are rejected instead of selecting an ambiguous session", () => {
  const cookies = parseCookies("a=one; session=first; session=second; b=two");
  assert.equal(cookies.get("a"), "one");
  assert.equal(cookies.get("b"), "two");
  assert.equal(cookies.has("session"), false);
});

test("constant-time comparison checks content and length", () => {
  assert.equal(safeEqual("same-state", "same-state"), true);
  assert.equal(safeEqual("same-state", "same-statf"), false);
  assert.equal(safeEqual("short", "longer"), false);
});

test("mutation requests require same origin and reject cross-site fetches", () => {
  assert.equal(isSameOriginMutation(new Request("https://trails.example/api/admin", {
    method: "POST",
    headers: { Origin: "https://trails.example", "Sec-Fetch-Site": "same-origin" },
  })), true);
  assert.equal(isSameOriginMutation(new Request("https://trails.example/api/admin", {
    method: "POST",
    headers: { Origin: "https://attacker.example", "Sec-Fetch-Site": "cross-site" },
  })), false);
  assert.equal(isSameOriginMutation(new Request("https://trails.example/api/admin", { method: "POST" })), false);
});

test("reviewers cannot manage user accounts", () => {
  const owner: AdminUser = { login: "DimitarVelichkovski", role: "owner" };
  const reviewer: AdminUser = { login: "reviewer-one", role: "reviewer" };
  assert.equal(canManageUsers(owner), true);
  assert.equal(canManageUsers(reviewer), false);
});

test("reviewer sessions created before owner-password mode are rejected", async () => {
  const env = {
    ADMIN_DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ login: "reviewer-one", role: "reviewer" }),
        }),
      }),
    },
  } as unknown as Env;
  const response = await handleAdminApi(new Request("https://trails.example/api/auth/session", {
    headers: { Cookie: `macedonia_admin_session=${"A".repeat(43)}` },
  }), env);
  assert.equal(response.status, 401);
});

test("owner-password mode rejects reviewer invitations", async () => {
  const env = {
    ADMIN_DB: {
      prepare: () => ({
        bind: () => ({
          first: async () => ({ login: "DimitarVelichkovski", role: "owner" }),
        }),
      }),
    },
  } as unknown as Env;
  const response = await handleAdminApi(new Request("https://trails.example/api/admin/users", {
    method: "POST",
    headers: {
      Cookie: `macedonia_admin_session=${"A".repeat(43)}`,
      Origin: "https://trails.example",
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
    },
    body: "{}",
  }), env);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "Reviewer sign-in is unavailable in owner-password mode.",
  });
});

test("metadata schema keeps winter, physical and technical difficulty separate", () => {
  assert.equal(validateMetadata(metadata), true);
  assert.equal(validateMetadata({ ...metadata, winter_difficulty: "T2" }), false);
  assert.equal(validateMetadata({ ...metadata, rights_confirmed: "yes" }), false);
  assert.equal(validateMetadata({ ...metadata, source_url: "javascript:alert(1)" }), false);
  assert.equal(validateMetadata({ ...metadata, source_date: "2026-02-31" }), false);
});

test("legacy metadata adapts without inventing rights or winter verification", () => {
  const adapted = adaptLegacyMetadata({
    slug: "sample-trail",
    name: "Sample trail",
    region: "Pelagonia",
    mountain: "Sample range",
    description: "A sample route.",
    physical_difficulty: "hard",
    technical_difficulty: "T3",
    rights_confirmed: false,
    sources: [
      { label: "Trail description", url: "https://example.org/trail" },
      { label: "OpenStreetMap route start", url: "https://example.org/map" },
    ],
  });
  assert.ok(adapted);
  assert.equal(adapted.physical_difficulty, "hard");
  assert.equal(adapted.technical_difficulty, "T3");
  assert.equal(adapted.winter_difficulty, "unknown");
  assert.equal(adapted.rights_confirmed, false);
  assert.deepEqual(adapted.sources, [{ label: "Trail description", url: "https://example.org/trail" }]);
  assert.equal(adapted.source_url, "https://example.org/trail");
  assert.equal(adaptLegacyMetadata({ name: "x".repeat(161) }), null);
});

test("legacy approval state maps to private review status, never publication", () => {
  assert.equal(legacyReviewStatus("published"), "needs_review");
  assert.equal(legacyReviewStatus("verified"), "needs_review");
  assert.equal(legacyReviewStatus("archived"), "archived");
  assert.equal(legacyReviewStatus("needs_review"), "needs_review");
});

test("legacy GPX imports require well-formed route geometry", () => {
  const track = `<gpx xmlns="http://www.topografix.com/GPX/1/1" version="1.1">
    <trk><trkseg><trkpt lat="41.1" lon="21.1"/><trkpt lat="41.2" lon="21.2"/></trkseg></trk>
  </gpx>`;
  const route = `<gpx><rte><rtept lat="41.1" lon="21.1"/><rtept lat="41.2" lon="21.2"/></rte></gpx>`;
  assert.equal(isValidLegacyGpx(track), true);
  assert.equal(isValidLegacyGpx(route), true);
  assert.equal(isValidLegacyGpx("<gpx>"), false);
  assert.equal(isValidLegacyGpx("<gpx></gpx>"), false);
  assert.equal(isValidLegacyGpx("<gpx><trk><trkseg><trkpt lat='' lon=''/><trkpt lat='41' lon='22'/></trkseg></trk></gpx>"), false);
  assert.equal(isValidLegacyGpx("<gpx><trk><trkseg><trkpt lat='NaN' lon='21'/><trkpt lat='41' lon='22'/></trkseg></trk></gpx>"), false);
  assert.equal(isValidLegacyGpx("<!DOCTYPE gpx [<!ENTITY x 'boom'>]><gpx>&x;</gpx>"), false);
});

test("malformed GPX is rejected before trail or private-object writes", async () => {
  let objectWrites = 0;
  const statements: string[] = [];
  const env = {
    ADMIN_DB: {
      prepare: (sql: string) => {
        statements.push(sql);
        return {
          bind: () => ({
            first: async () => ({ login: "DimitarVelichkovski", role: "owner" }),
          }),
        };
      },
    },
    PRIVATE_TRAILS_R2: {
      put: async () => { objectWrites += 1; },
    },
  } as unknown as Env;
  const form = new FormData();
  form.append("metadata", new File([JSON.stringify({ slug: "sample-route", name: "Sample route" })], "metadata.json"));
  form.append("generated", new File(["{}"], "generated.json"));
  form.append("gpx", new File(["<gpx>"], "route.gpx"));
  form.append("geojson", new File([JSON.stringify({
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[21, 41], [21.1, 41.1]] },
  })], "route.geojson"));
  const response = await handleAdminApi(new Request("https://trails.example/api/admin/import/trail", {
    method: "POST",
    headers: {
      Cookie: `macedonia_admin_session=${"A".repeat(43)}`,
      Origin: "https://trails.example",
      "Sec-Fetch-Site": "same-origin",
    },
    body: form,
  }), env);
  assert.equal(response.status, 400);
  assert.equal(objectWrites, 0);
  assert.equal(statements.some((sql) => sql.includes("INSERT INTO trails")), false);
});

test("legacy GeoJSON accepts only finite route geometry", () => {
  assert.equal(isLegacyRouteGeoJson({
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[21, 41, 500], [21.1, 41.1, 700]] },
  }), true);
  assert.equal(isLegacyRouteGeoJson({
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[21, 91], [21.1, 41.1]] },
  }), false);
  assert.equal(isLegacyRouteGeoJson({ type: "Feature", geometry: { type: "Point", coordinates: [21, 41] } }), false);
});

test("short source map lines are regenerated from GPX points without changing the source", () => {
  const original = {
    type: "Feature",
    properties: { source: "legacy" },
    geometry: { type: "LineString", coordinates: [[21, 41]] },
  };
  assert.equal(hasRepairableShortGeoJsonLine(original), true);
  assert.equal(legacyGeometryWarning(original), true);
  const repaired = repairLegacyGeoJsonFromGpx(original, [[[21, 41, 500], [21.1, 41.1, 700]]]);
  assert.ok(repaired);
  assert.equal(isLegacyRouteGeoJson(repaired), true);
  assert.equal(legacyGeometryWarning(repaired), false);
  assert.equal(legacyGeometryWarning({ type: "Feature", geometry: { type: "Point", coordinates: [21, 41] } }), null);
  assert.deepEqual((repaired as { properties: unknown }).properties, { source: "legacy" });
  assert.deepEqual(original.geometry.coordinates, [[21, 41]]);
  assert.equal(repairLegacyGeoJsonFromGpx(original, []), null);
  const multiLine = {
    type: "Feature",
    geometry: { type: "MultiLineString", coordinates: [[[21, 41]], [[22, 42], [22.1, 42.1]]] },
  };
  const repairedMulti = repairLegacyGeoJsonFromGpx(multiLine, [
    [[21, 41], [21.1, 41.1]],
    [[22, 42], [22.1, 42.1]],
  ]);
  assert.ok(repairedMulti);
  assert.equal(isLegacyRouteGeoJson(repairedMulti), true);
  assert.equal(repairLegacyGeoJsonFromGpx(original, [[[181, 41], [21.1, 41.1]]]), null);
});

test("approval remains blocked until current field checks and private route files exist", () => {
  const gaps = approvalGaps(metadata, false, false, new Set());
  assert.ok(gaps.some((gap) => gap.includes("winter difficulty")));
  assert.ok(gaps.includes("private GPX and GeoJSON files are required"));
  assert.ok(approvalGaps(metadata, true, true, new Set(), true)
    .includes("GPX and GeoJSON geometry needs repair"));
  assert.ok(gaps.includes("publication rights are not confirmed") === false);
});

test("trail slugs reject traversal and non-normalized names", () => {
  assert.equal(isValidSlug("sample-route-2"), true);
  assert.equal(isValidSlug("../sample-route"), false);
  assert.equal(isValidSlug("Sample Route"), false);
});

test("oversized JSON bodies are rejected while reading", async () => {
  const request = new Request("https://trails.example/api/admin", {
    method: "POST",
    body: JSON.stringify({ value: "x".repeat(100) }),
    headers: { "Content-Type": "application/json" },
  });
  assert.equal(await readJsonObject(request, 32), null);
});

test("private APIs deny unauthenticated trail and route access", async () => {
  const env = {} as Env;
  for (const path of [
    "/api/admin/trails",
    "/api/admin/trails/00000000-0000-4000-8000-000000000001/files/gpx",
    "/api/admin/trails/00000000-0000-4000-8000-000000000001/source-files",
    "/api/admin/trails/00000000-0000-4000-8000-000000000001/source-files/REVIEW.md",
    "/api/admin/trails/00000000-0000-4000-8000-000000000001/source-files/route.geojson",
    "/api/admin/users",
    "/api/admin/import/trail",
    "/api/admin/import/status",
    "/api/admin/import/library",
    "/api/admin/import/library/status",
    "/api/admin/library-source/IMPORT_REPORT.md",
  ]) {
    const response = await handleAdminApi(new Request(`https://trails.example${path}`), env);
    assert.equal(response.status, 401, path);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});

test("admin password login requires same-origin requests and configured credentials", async () => {
  const sameOrigin = {
    Origin: "https://trails.example",
    "Sec-Fetch-Site": "same-origin",
    "Content-Type": "application/json",
  };
  const badOrigin = await handleAdminApi(new Request("https://trails.example/api/auth/login", {
    method: "POST",
    headers: { ...sameOrigin, Origin: "https://attacker.example", "Sec-Fetch-Site": "cross-site" },
    body: JSON.stringify({ password: "example-password" }),
  }), { ADMIN_PASSWORD: "example-password" } as Env);
  assert.equal(badOrigin.status, 403);

  const missingConfig = await handleAdminApi(new Request("https://trails.example/api/auth/login", {
    method: "POST",
    headers: sameOrigin,
    body: JSON.stringify({ password: "example-password" }),
  }), {} as Env);
  assert.equal(missingConfig.status, 503);
  const shortConfig = await handleAdminApi(new Request("https://trails.example/api/auth/login", {
    method: "POST",
    headers: sameOrigin,
    body: JSON.stringify({ password: "wrong-password" }),
  }), { ADMIN_PASSWORD: "example-password" } as Env);
  assert.equal(shortConfig.status, 401);
  const testingPassword = await handleAdminApi(new Request("https://trails.example/api/auth/login", {
    method: "POST",
    headers: sameOrigin,
    body: JSON.stringify({ password: "wrong-password" }),
  }), { ADMIN_PASSWORD: "admin" } as Env);
  assert.equal(testingPassword.status, 401);

  const tooShortConfig = await handleAdminApi(new Request("https://trails.example/api/auth/login", {
    method: "POST",
    headers: sameOrigin,
    body: JSON.stringify({ password: "wrong-password" }),
  }), { ADMIN_PASSWORD: "nope" } as Env);
  assert.equal(tooShortConfig.status, 503);
});

test("incorrect admin password is rejected without creating a session", async () => {
  const response = await handleAdminApi(new Request("https://trails.example/api/auth/login", {
    method: "POST",
    headers: {
      Origin: "https://trails.example",
      "Sec-Fetch-Site": "same-origin",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ password: "wrong-password" }),
  }), { ADMIN_PASSWORD: "correct-password-with-enough-length-123456" } as Env);
  assert.equal(response.status, 401);
  assert.equal(response.headers.has("set-cookie"), false);
});
