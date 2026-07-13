const state = { trails: [], visible: [], currentSlug: null, detail: null, dirty: false, map: null, routeLayer: null };
const $ = (selector) => document.querySelector(selector);
const form = $("#review-form");

async function request(url, options = {}) {
  let response;
  try {
    response = await fetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  } catch {
    throw new Error("The local review server is not running. Double-click Start Trail Review.cmd, then reload this page.");
  }
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status})`);
    error.missing = payload.missing || [];
    throw error;
  }
  return payload;
}

function toast(message, error = false) {
  const element = $("#toast");
  element.textContent = message;
  element.className = `toast show${error ? " error" : ""}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { element.className = "toast"; }, 2600);
}

function setDirty(value) {
  state.dirty = value;
  $("#save-state").textContent = value ? "Unsaved changes" : "All changes saved";
  $("#save").disabled = !state.currentSlug || !value;
}

function renderMetrics() {
  const reviewed = state.trails.filter((trail) => trail.status === "published").length;
  const archived = state.trails.filter((trail) => trail.status === "archived").length;
  const total = state.trails.length - archived;
  const percent = total ? Math.round(reviewed / total * 100) : 0;
  $("#progress-label").textContent = `${percent}%`;
  $("#progress-bar").style.width = `${percent}%`;
  $("#progress-copy").textContent = `${reviewed} reviewed · ${total - reviewed} remaining · ${archived} archived`;
}

function applyFilters() {
  const query = $("#search").value.trim().toLowerCase();
  const status = $("#status-filter").value;
  state.visible = state.trails.filter((trail) => {
    const text = `${trail.name} ${trail.slug} ${trail.region} ${trail.mountain}`.toLowerCase();
    return (!query || text.includes(query)) && (status === "all" || trail.status === status);
  });
  renderQueue();
}

function renderQueue() {
  const list = $("#trail-list");
  list.replaceChildren();
  if (!state.visible.length) {
    const empty = document.createElement("p");
    empty.className = "source-empty";
    empty.textContent = "No trails match this filter.";
    list.append(empty);
    return;
  }
  state.visible.forEach((trail, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `trail-item${trail.slug === state.currentSlug ? " active" : ""}`;
    button.addEventListener("click", () => selectTrail(trail.slug));
    const number = document.createElement("span");
    number.className = "trail-index";
    number.textContent = String(index + 1).padStart(2, "0");
    const copy = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = trail.name;
    const details = document.createElement("small");
    details.textContent = `${trail.distance_km} km · ${trail.region || "region pending"}${trail.missing.length ? ` · ${trail.missing.length} missing` : ""}`;
    copy.append(title, details);
    const badge = document.createElement("span");
    badge.className = `trail-state${trail.status === "published" ? " reviewed" : trail.status === "archived" ? " archived" : ""}`;
    badge.textContent = trail.status === "published" ? "Reviewed" : trail.status === "archived" ? "Archived" : "Review";
    button.append(number, copy, badge);
    list.append(button);
  });
}

async function refreshTrails() {
  const payload = await request("/api/trails");
  state.trails = payload.trails;
  renderMetrics();
  applyFilters();
}

function confirmLeave() {
  return !state.dirty || window.confirm("Discard unsaved changes to this trail?");
}

async function selectTrail(slug, force = false) {
  if (!force && slug === state.currentSlug) return;
  if (!force && !confirmLeave()) return;
  try {
    const detail = await request(`/api/trails/${encodeURIComponent(slug)}`);
    state.currentSlug = slug;
    state.detail = detail;
    fillForm(detail);
    renderQueue();
    updateNavigation();
    await renderMap(slug);
    setDirty(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch (error) {
    toast(error.message, true);
  }
}

function setField(name, value) {
  const input = form.elements.namedItem(name);
  if (input) input.value = value ?? "";
}

function applyDifficultyColors() {
  const physical = form.elements.namedItem("physical_difficulty");
  const technical = form.elements.namedItem("technical_difficulty");
  physical.className = `difficulty-select physical-${physical.value}`;
  technical.className = `difficulty-select technical-${technical.value.toLowerCase()}`;
}

function fillForm(detail) {
  const metadata = detail.metadata;
  $("#page-title").textContent = metadata.name;
  $("#slug-label").textContent = metadata.slug;
  setField("name", metadata.name);
  setField("region", metadata.region);
  setField("mountain", metadata.mountain);
  setField("description", metadata.description);
  setField("physical_difficulty", metadata.physical_difficulty || "unknown");
  setField("technical_difficulty", metadata.technical_difficulty || "unknown");
  applyDifficultyColors();
  setField("water", metadata.water);
  setField("access", metadata.access);
  setField("parking", metadata.parking);
  setField("markings", metadata.markings);
  setField("hazards", (metadata.hazards || []).join("\n"));
  setField("review_notes", metadata.review_notes);
  form.elements.namedItem("rights_confirmed").checked = Boolean(metadata.rights_confirmed);
  form.querySelectorAll('input[name="season"]').forEach((checkbox) => { checkbox.checked = (metadata.recommended_seasons || []).includes(checkbox.value); });
  renderSources(metadata.sources || []);

  const generated = detail.generated;
  $("#fact-distance").textContent = `${generated.distance_km ?? "—"} km`;
  $("#fact-ascent").textContent = generated.elevation_min_m == null ? "Pending" : `${generated.ascent_m} m`;
  $("#fact-duration").textContent = generated.estimated_duration_hours ? `~${generated.estimated_duration_hours} h` : "—";
  $("#fact-type").textContent = (generated.route_type_suggestion || "—").replaceAll("_", " ");
  renderApproval(detail.missing);
  const archived = metadata.status === "archived";
  $("#archive").textContent = archived ? "Restore to review" : "Remove from catalog";
  $("#archive").classList.toggle("danger", !archived);
  $("#open-public").disabled = archived;
  $("#approve").disabled = archived;
}

function renderApproval(missing) {
  const card = $(".approval-card");
  const list = $("#missing-list");
  list.replaceChildren();
  if (!missing.length) {
    card.classList.add("ready");
    $("#approval-state").textContent = "Ready to approve";
  } else {
    card.classList.remove("ready");
    $("#approval-state").textContent = `${missing.length} item${missing.length === 1 ? "" : "s"} missing`;
    missing.forEach((item) => {
      const li = document.createElement("li");
      li.textContent = item;
      list.append(li);
    });
  }
}

function renderSources(sources) {
  const list = $("#source-list");
  list.replaceChildren();
  sources.forEach((source) => addSourceRow(source));
  if (!sources.length) renderSourceEmpty();
}

function renderSourceEmpty() {
  if ($("#source-list .source-row")) return;
  const empty = document.createElement("div");
  empty.className = "source-empty";
  empty.textContent = "No trail-specific source has been added yet.";
  $("#source-list").append(empty);
}

function addSourceRow(source = { label: "", url: "" }) {
  $("#source-list .source-empty")?.remove();
  const row = document.createElement("div");
  row.className = "source-row";
  const label = document.createElement("input");
  label.className = "source-label";
  label.placeholder = "Source label";
  label.value = source.label || "";
  const url = document.createElement("input");
  url.className = "source-url";
  url.type = "url";
  url.placeholder = "https://…";
  url.value = source.url || "";
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "remove-source";
  remove.textContent = "Remove";
  remove.addEventListener("click", () => { row.remove(); renderSourceEmpty(); setDirty(true); });
  row.append(label, url, remove);
  $("#source-list").append(row);
  label.addEventListener("input", () => setDirty(true));
  url.addEventListener("input", () => setDirty(true));
}

function gatherForm() {
  const value = (name) => form.elements.namedItem(name).value.trim();
  const sources = [...document.querySelectorAll(".source-row")].map((row) => ({
    label: row.querySelector(".source-label").value.trim(),
    url: row.querySelector(".source-url").value.trim(),
  })).filter((source) => source.label && source.url);
  return {
    name: value("name"), region: value("region"), mountain: value("mountain"), description: value("description"),
    physical_difficulty: value("physical_difficulty"), technical_difficulty: value("technical_difficulty"),
    water: value("water"), access: value("access"), parking: value("parking"), markings: value("markings"),
    hazards: value("hazards").split("\n").map((item) => item.trim()).filter(Boolean),
    recommended_seasons: [...form.querySelectorAll('input[name="season"]:checked')].map((input) => input.value),
    review_notes: value("review_notes"), rights_confirmed: form.elements.namedItem("rights_confirmed").checked, sources,
  };
}

async function saveTrail(notify = true) {
  if (!state.currentSlug) return null;
  $("#save").disabled = true;
  $("#save-state").textContent = "Saving and rebuilding catalog…";
  try {
    const payload = await request(`/api/trails/${encodeURIComponent(state.currentSlug)}`, { method: "PUT", body: JSON.stringify(gatherForm()) });
    state.detail = payload;
    setDirty(false);
    renderApproval(payload.missing);
    await refreshTrails();
    if (notify) toast("Trail saved and catalog rebuilt.");
    return payload;
  } catch (error) {
    setDirty(true);
    toast(error.message, true);
    throw error;
  }
}

async function approveTrail() {
  try {
    const saved = await saveTrail(false);
    if (!saved || saved.missing.length) {
      toast(`Complete: ${saved?.missing.join(", ") || "approval checklist"}`, true);
      return;
    }
    if (!window.confirm("Approve this trail for the public catalog?")) return;
    await request(`/api/trails/${encodeURIComponent(state.currentSlug)}/approve`, { method: "POST", body: "{}" });
    toast("Trail approved. Moving to the next review.");
    await refreshTrails();
    const next = state.trails.find((trail) => trail.status !== "published");
    if (next) await selectTrail(next.slug, true);
    else await selectTrail(state.currentSlug, true);
  } catch (error) {
    toast(error.missing?.length ? `Complete: ${error.missing.join(", ")}` : error.message, true);
  }
}

async function toggleArchive() {
  if (!state.currentSlug) return;
  const archived = state.detail?.metadata?.status === "archived";
  if (!archived && state.dirty) {
    try { await saveTrail(false); } catch { return; }
  }
  const question = archived
    ? "Restore this trail to the human review queue?"
    : "Remove this trail from the catalog? Its GPX and metadata will be preserved and it can be restored later.";
  if (!window.confirm(question)) return;
  try {
    const action = archived ? "restore" : "archive";
    await request(`/api/trails/${encodeURIComponent(state.currentSlug)}/${action}`, { method: "POST", body: "{}" });
    const slug = state.currentSlug;
    $("#status-filter").value = "needs_review";
    await refreshTrails();
    if (archived) {
      await selectTrail(slug, true);
      toast("Trail restored to the review queue.");
    } else {
      const next = state.visible[0];
      if (next) await selectTrail(next.slug, true);
      toast("Trail archived and removed from the public catalog.");
    }
  } catch (error) {
    toast(error.message, true);
  }
}

async function importTrail(event) {
  event.preventDefault();
  const addForm = $("#add-form");
  const name = addForm.elements.namedItem("new_name").value.trim();
  const file = addForm.elements.namedItem("new_gpx").files[0];
  if (!name || !file) { toast("Enter a trail name and choose a GPX file.", true); return; }
  const submit = addForm.querySelector('button[type="submit"]');
  submit.disabled = true;
  submit.textContent = "Importing…";
  try {
    const response = await fetch("/api/trails/import", {
      method: "POST",
      headers: { "X-Trail-Name": encodeURIComponent(name), "X-Filename": encodeURIComponent(file.name) },
      body: file,
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || "GPX import failed.");
    $("#add-dialog").close();
    addForm.reset();
    $("#status-filter").value = "needs_review";
    await refreshTrails();
    await selectTrail(payload.slug, true);
    toast("GPX imported. Complete the new trail review.");
  } catch (error) {
    toast(error instanceof TypeError ? "The local review server is not running. Restart the review desk and try again." : error.message, true);
  } finally {
    submit.disabled = false;
    submit.textContent = "Import GPX";
  }
}

function updateNavigation() {
  const index = state.visible.findIndex((trail) => trail.slug === state.currentSlug);
  const fullIndex = state.trails.findIndex((trail) => trail.slug === state.currentSlug);
  $("#position").textContent = `${fullIndex + 1} OF ${state.trails.length}`;
  $("#previous").disabled = index <= 0;
  $("#next").disabled = index < 0 || index >= state.visible.length - 1;
}

function move(direction) {
  const index = state.visible.findIndex((trail) => trail.slug === state.currentSlug);
  const target = state.visible[index + direction];
  if (target) selectTrail(target.slug);
}

async function renderMap(slug) {
  if (!state.map) {
    $("#map").replaceChildren();
    state.map = L.map("map", { zoomControl: true, scrollWheelZoom: false }).setView([41.65, 21.7], 8);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 17, attribution: "© OpenStreetMap contributors" }).addTo(state.map);
  }
  if (state.routeLayer) state.map.removeLayer(state.routeLayer);
  const response = await fetch(`/routes/${encodeURIComponent(slug)}.geojson`);
  if (!response.ok) throw new Error("Could not load GPX geometry.");
  const geojson = await response.json();
  state.routeLayer = L.geoJSON(geojson, { style: { color: "#dfff51", weight: 5, opacity: 1 } }).addTo(state.map);
  state.map.fitBounds(state.routeLayer.getBounds(), { padding: [25, 25] });
  setTimeout(() => state.map.invalidateSize(), 0);
}

form.addEventListener("input", () => setDirty(true));
form.addEventListener("change", () => setDirty(true));
form.elements.namedItem("physical_difficulty").addEventListener("change", applyDifficultyColors);
form.elements.namedItem("technical_difficulty").addEventListener("change", applyDifficultyColors);
$("#search").addEventListener("input", applyFilters);
$("#status-filter").addEventListener("change", applyFilters);
$("#previous").addEventListener("click", () => move(-1));
$("#next").addEventListener("click", () => move(1));
$("#add-source").addEventListener("click", () => { addSourceRow(); setDirty(true); });
$("#save").addEventListener("click", () => saveTrail());
$("#approve").addEventListener("click", approveTrail);
$("#archive").addEventListener("click", toggleArchive);
$("#open-public").addEventListener("click", () => state.currentSlug && window.open(`http://localhost:3000/trails/${state.currentSlug}/`, "_blank"));
$("#open-add").addEventListener("click", () => $("#add-dialog").showModal());
$("#cancel-add").addEventListener("click", () => $("#add-dialog").close());
$("#add-form").addEventListener("submit", importTrail);
document.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); saveTrail(); }
});
window.addEventListener("beforeunload", (event) => { if (state.dirty) { event.preventDefault(); event.returnValue = ""; } });

(async function init() {
  try {
    await refreshTrails();
    const first = state.visible[0] || state.trails[0];
    if (first) await selectTrail(first.slug, true);
  } catch (error) {
    toast(error.message, true);
  }
})();
