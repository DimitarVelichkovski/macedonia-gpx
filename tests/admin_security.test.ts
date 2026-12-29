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

test("metadata schema keeps winter, physical and technical difficulty separate", () => {
  assert.equal(validateMetadata(metadata), true);
  assert.equal(validateMetadata({ ...metadata, winter_difficulty: "T2" }), false);
  assert.equal(validateMetadata({ ...metadata, rights_confirmed: "yes" }), false);
  assert.equal(validateMetadata({ ...metadata, source_url: "javascript:alert(1)" }), false);
  assert.equal(validateMetadata({ ...metadata, source_date: "2026-02-31" }), false);
});

test("approval remains blocked until current field checks and private route files exist", () => {
  const gaps = approvalGaps(metadata, false, false, new Set());
  assert.ok(gaps.some((gap) => gap.includes("winter difficulty")));
  assert.ok(gaps.includes("private GPX and GeoJSON files are required"));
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
    "/api/admin/users",
  ]) {
    const response = await handleAdminApi(new Request(`https://trails.example${path}`), env);
    assert.equal(response.status, 401, path);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});

test("OAuth callback rejects missing state before exchanging a code", async () => {
  const response = await handleAdminApi(new Request(
    "https://trails.example/api/auth/callback?code=not-a-real-code&state=state",
  ), {} as Env);
  assert.equal(response.status, 400);
  assert.match(response.headers.get("set-cookie") ?? "", /Max-Age=0/);
});
