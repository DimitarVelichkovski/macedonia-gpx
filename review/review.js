let authorization = "";
async function deskFetch(url, options = {}) {
  if (new URL(url, location.href).origin !== location.origin) throw new Error("Invalid destination");
  const response = await fetch(url, {
    ...options, redirect: "error", headers: { ...options.headers, Authorization: authorization },
  });
  if (response.status === 401) {
    authorization = "";
    sessionStorage.removeItem("desk");
    document.body.classList.add("locked");
    throw new Error("Check the temporary password in the admin terminal.");
  }
  return response;
}

const state = { trails: [], visible: [], currentSlug: null, detail: null, dirty: false, map: null, routeLayer: null };
const $ = (selector) => document.querySelector(selector);
const form = $("#review-form");

async function request(url, options = {}) {
  let response;
  try {
    response = await deskFetch(url, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  } catch (error) {
    if (!authorization) throw error;
    throw new Error("The local review server is not running. Run bash scripts/linux.sh review, then reload this page.");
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
  const queued = state.trails.filter(t => t.status === "verified").length;
  const reviewed = queued + state.trails.filter((trail) => trail.status === "published").length;
  const archived = state.trails.filter((trail) => trail.status === "archived").length;
  const total = state.trails.length - archived;
  const percent = total ? Math.round(reviewed / total * 100) : 0;
  $("#progress-label").textContent = `${percent}%`;
  $("#progress-bar").style.width = `${percent}%`;
  $("#progress-copy").textContent = `${state.trails.length} total · ${reviewed} reviewed · ${total - reviewed} remaining · ${archived} archived`;
}

function applyFilters() {
  const query = $("#search").value.trim().toLowerCase();
  const status = $("#status-filter").value;
  state.visible = state.trails.filter((trail) => {
    const text = `${trail.name} ${trail.slug} ${trail.region} ${trail.mountain}`.toLowerCase();
    return (!query || text.includes(query)) && (status === "all" || trail.status === status || (status === "pilot" && trail.pilot));
  });
  renderQueue();
  updateNavigation();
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
    badge.textContent = trail.status === "verified" ? "Verified" : trail.status === "published" ? "Approved" : trail.status === "archived" ? "Archived" : "Review";
    button.append(number, copy, badge);
    list.append(button);
  });
}

async function refreshTrails() {
  const payload = await request("/api/trails");
  state.trails = payload.trails;
  $("#open-add").hidden = !payload.allowImport;
  renderMetrics();
  applyFilters();
}

function confirmLeave() {
  return !state.dirty || window.confirm("Discard unsaved changes to this trail?");
}

async function selectTrail(slug, force = false) {
  if (!force && slug === state.currentSlug) return;
  if (!force && !confirmLeave()) return;
  const wasInert = document.body.inert;
  document.body.inert = true;
  try {
    const detail = await request(`/api/trails/${encodeURIComponent(slug)}`);
    state.currentSlug = slug;
    try {
      localStorage.setItem("review-position", slug);
    } catch {
      toast("Browser storage unavailable. Resume is disabled.", true);
    }
    state.detail = detail;
    fillForm(detail);
    renderQueue();
    updateNavigation();
    setDirty(false);
    if (matchMedia("(max-width: 760px)").matches) $(".workspace").scrollIntoView();
    await renderMap(slug);
    if (!matchMedia("(max-width: 760px)").matches) window.scrollTo({ top: 0 });
  } catch (error) {
    toast(error.message, true);
  } finally {
    document.body.inert = wasInert;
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

const extraFields = ["source_url", "source_date", "license", "elevation_profile", "duplicates", "municipality", "national_park", "nearest_settlement", "nearby_huts", "winter_conditions", "permission_evidence", "attribution"];

function present(value) {
  return Array.isArray(value) ? value.length > 0 : Boolean(value?.trim() && value !== "unknown");
}

function copyEstimate(field, suggestion) {
  if (field === "recommended_seasons") {
    for (const checkbox of form.querySelectorAll('[name="season"]')) checkbox.checked = suggestion.includes(checkbox.value);
  } else {
    setField(field, Array.isArray(suggestion) ? suggestion.join("\n") : suggestion);
  }
  applyDifficultyColors();
  setDirty(true);
  renderField(field);
}

async function fieldAction(action, field) {
  if (state.dirty) return toast("Save edits before reviewing individual fields.", true);
  const label = field.replaceAll("_", " ");
  const hint = field === "technical_difficulty" ? "Describe the snow-free terrain and its source." : "Record your source or observation.";
  const evidence = action === "verify" ? window.prompt(`Verify saved ${label}. ${hint}`) : "";
  if (action === "verify" && !evidence?.trim()) return;
  document.body.inert = true;
  try {
    const url = `/api/trails/${encodeURIComponent(state.currentSlug)}/${action}`;
    const payload = await request(url, {
      method: "POST", body: JSON.stringify({ revision: state.detail.revision, field, evidence }),
    });
    state.detail = payload;
    renderResearch(payload);
    renderApproval(payload.missing);
    toast(action === "regenerate" ? "Estimate refreshed. Saved values unchanged." : "Field review updated locally.");
  } catch (error) {
    toast(error.message, true);
  } finally {
    document.body.inert = false;
  }
}

function fieldButton(label, onClick) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button secondary";
  button.textContent = label;
  button.addEventListener("click", onClick);
  return button;
}

function claimNotes(claim) {
  return Object.entries(claim || {}).filter(([, value]) => value)
    .map(([key, value]) => `${key.replaceAll("_", " ")} · ${value}`);
}

function renderField(field) {
  const { metadata, pilot, verified } = state.detail;
  const control = field === "recommended_seasons" ? form.querySelector("fieldset") : form.elements.namedItem(field).closest("label");
  let panel = document.getElementById(`review-${field}`);
  if (!panel) {
    const wrapper = document.createElement("div");
    wrapper.className = "field-review";
    panel = document.createElement("div");
    panel.id = `review-${field}`;
    control.replaceWith(wrapper);
    wrapper.append(control, panel);
  }
  const value = gatherForm()[field];
  const record = verified[field];
  const checked = record && JSON.stringify(record.value) === JSON.stringify(value);
  const suggestion = pilot.fields?.[field];
  const badge = document.createElement("strong");
  badge.textContent = checked ? `Verified · ${record.verified_on}` : present(value) ? "Estimated · unverified" : "Missing";
  panel.replaceChildren(badge);
  const draft = metadata.status === "needs_review";
  if (draft && present(value)) {
    panel.append(fieldButton(checked ? "Undo verification" : "Verify saved field", () => fieldAction(checked ? "unverify" : "verify", field)));
  }
  if (checked) {
    const note = document.createElement("p");
    note.textContent = [record.evidence, ...record.references, ...claimNotes(record.claim), record.uncertainty].filter(Boolean).join(" · ");
    panel.append(note);
  }
  if (!pilot.fields) return;
  const details = document.createElement("details");
  const summary = document.createElement("summary");
  summary.textContent = present(suggestion) ? "Estimate and sources" : "No estimate · check evidence";
  const text = document.createElement("p");
  text.textContent = [
    Array.isArray(suggestion) ? suggestion.join(", ") : suggestion,
    pilot.uncertainty?.[field] || "Check against a trail-specific source before approval.",
    ...(pilot.sources?.[field] || []),
    ...claimNotes(pilot.claim_evidence?.[field]),
  ].filter(Boolean).join("\n");
  details.append(summary, text);
  if (draft && present(suggestion)) {
    details.append(fieldButton("Copy into draft", () => copyEstimate(field, suggestion)));
  }
  if (draft) details.append(fieldButton("Regenerate estimate", () => fieldAction("regenerate", field)));
  panel.append(details);
}

function renderResearch(detail) {
  const { pilot, metadata } = detail;
  for (const field of detail.fields) renderField(field);
  const inventory = pilot.inventory || {};
  $("#research-summary").textContent = pilot.fields ? "Pilot evidence and uncertainty" : "Private review · no pilot estimates";
  $("#research-notes").textContent = [
    inventory.original_name && `Original name · ${inventory.original_name}`,
    (inventory.source || metadata.source) && `Source · ${inventory.source || metadata.source}`,
    ...(inventory.original_sources || []).map(item => `${item.label} · ${item.url}`),
    ...(pilot.notes || []),
    ...(pilot.evidence || []).map(item => `${item.label} · ${item.url}`),
  ].filter(Boolean).join("\n");
  const gaps = ["source_date", "license", "permission_evidence"].filter(key => !present(metadata[key]));
  $("#rights-gaps").textContent = gaps.length ? "Missing · " + gaps.map(key => key.replaceAll("_", " ")).join(", ") : "Check the saved permission and attribution before confirming rights.";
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
  form.elements.namedItem("rights_confirmed").checked = metadata.rights_confirmed === true;
  form.querySelectorAll('input[name="season"]').forEach((checkbox) => { checkbox.checked = (metadata.recommended_seasons || []).includes(checkbox.value); });
  renderSources(metadata.sources || []);
  for (const field of extraFields) setField(field, metadata[field]);
  renderResearch(detail);
  state.savedForm = gatherForm();

  const generated = detail.generated;
  $("#fact-distance").textContent = `${generated.distance_km ?? "—"} km`;
  $("#fact-ascent").textContent = generated.elevation_min_m == null ? "Pending" : `${generated.ascent_m} m`;
  $("#fact-duration").textContent = generated.estimated_duration_hours ? `~${generated.estimated_duration_hours} h` : "—";
  $("#descent").textContent = generated.elevation_min_m == null ? "Pending" : generated.descent_m + " m";
  $("#gradient").textContent = generated.mean_absolute_grade_percent == null ? "Pending" : generated.mean_absolute_grade_percent + "%";
  $("#effort").textContent = (generated.physical_difficulty_suggestion || "—").replaceAll("_", " ");
  $("#fact-type").textContent = (generated.route_type_suggestion || "—").replaceAll("_", " ");
  renderApproval(detail.missing);
  const archived = metadata.status === "archived";
  form.inert = archived;
  $("#archive").textContent = archived ? "Restore to review" : "Archive locally";
  $("#archive").classList.toggle("danger", !archived);
  $("#open-public").disabled = archived;
  $("#approve").disabled = archived;
  $("#approve").textContent = ["published", "verified"].includes(metadata.status) ? "Remove approval" : "Approve & next →";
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
    ...Object.fromEntries(extraFields.map(field => [field, value(field)])),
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
  const wasInert = document.body.inert;
  document.body.inert = true;
  $("#save").disabled = true;
  $("#save-state").textContent = "Saving private edits…";
  try {
    const changes = Object.entries(gatherForm()).filter(([field, value]) =>
      JSON.stringify(value) !== JSON.stringify(state.savedForm[field]));
    const payload = await request(`/api/trails/${encodeURIComponent(state.currentSlug)}`, {
      method: "PUT", body: JSON.stringify({ ...Object.fromEntries(changes), revision: state.detail.revision }),
    });
    state.detail = payload;
    fillForm(payload);
    setDirty(false);
    renderApproval(payload.missing);
    await refreshTrails();
    if (notify) toast("Trail saved locally.");
    return payload;
  } catch (error) {
    setDirty(true);
    toast(error.message, true);
    throw error;
  } finally {
    document.body.inert = wasInert;
  }
}

async function approveTrail() {
  if (!state.currentSlug || document.body.inert) return;
  document.body.inert = true;
  try {
    const slug = state.currentSlug;
    const position = state.visible.findIndex(t => t.slug === slug);
    const following = state.visible.slice(position + 1).find(t => t.status === "needs_review");
    if (["published", "verified"].includes(state.detail?.metadata.status)) {
      if (state.dirty) return toast("Save edits first to remove approval.", true);
      await request(`/api/trails/${encodeURIComponent(slug)}/restore`, { method: "POST", body: JSON.stringify({ revision: state.detail.revision }) });
      await refreshTrails();
      await selectTrail(slug, true);
      return;
    }
    const saved = state.dirty ? await saveTrail(false) : state.detail;
    if (!saved || saved.missing.length) {
      toast(`Complete: ${saved?.missing.join(", ") || "approval checklist"}`, true);
      return;
    }
    if (state.currentSlug !== slug || saved.metadata.slug !== slug || state.dirty) return;
    if (!window.confirm("Approve this trail for the local release snapshot? Check all estimates, sources and rights first.")) return;
    await request(`/api/trails/${encodeURIComponent(slug)}/approve`, { method: "POST", body: JSON.stringify({ revision: saved.revision }) });
    toast("Approved locally. No files published.");
    await refreshTrails();
    const next = state.visible.find(t => t.slug === following?.slug && t.status === "needs_review")
      || state.visible.find(t => t.status === "needs_review");
    if (next) await selectTrail(next.slug, true);
    else await selectTrail(state.currentSlug, true);
  } catch (error) {
    toast(error.missing?.length ? `Complete: ${error.missing.join(", ")}` : error.message, true);
  } finally {
    document.body.inert = false;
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
    : "Archive locally? Any public listing will remain online.";
  if (!window.confirm(question)) return;
  try {
    const action = archived ? "restore" : "archive";
    await request(`/api/trails/${encodeURIComponent(state.currentSlug)}/${action}`, { method: "POST", body: JSON.stringify({ revision: state.detail.revision }) });
    const slug = state.currentSlug;
    $("#status-filter").value = "needs_review";
    await refreshTrails();
    if (archived) {
      await selectTrail(slug, true);
      toast("Trail restored to the review queue.");
    } else {
      const next = state.visible[0];
      await selectTrail(next?.slug || slug, true);
      toast("Archived locally.");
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
    const response = await deskFetch("/api/trails/import", {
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

  $("#position").textContent = `${index < 0 ? "—" : index + 1} OF ${state.visible.length} MATCHES`;
  $("#previous").disabled = index <= 0;
  $("#next").disabled = index < 0 || index >= state.visible.length - 1;
}

function move(direction) {
  const index = state.visible.findIndex((trail) => trail.slug === state.currentSlug);
  const target = state.visible[index + direction];
  if (target) selectTrail(target.slug);
}

async function renderMap(slug) {
  $("#profile").hidden = true;
  $("#profile-range").textContent = "";
  if (!state.map) {
    $("#map").replaceChildren();
    state.map = L.map("map", { zoomControl: true, scrollWheelZoom: false, maxZoom: 18 });
  }
  if (state.routeLayer) state.map.removeLayer(state.routeLayer);
  const response = await deskFetch(`/routes/${encodeURIComponent(slug)}.geojson`);
  if (!response.ok) throw new Error("Could not load GPX geometry.");
  const geojson = await response.json();
  if (state.currentSlug !== slug) return;
  drawProfile(geojson.geometry);
  state.routeLayer = L.geoJSON(geojson, { style: { color: "#dfff51", weight: 5, opacity: 1 } }).addTo(state.map);
  state.map.fitBounds(state.routeLayer.getBounds(), { padding: [25, 25] });
  setTimeout(() => state.map.invalidateSize(), 0);
}

function drawProfile(geometry) {
  const canvas = $("#profile");
  const ctx = canvas.getContext("2d");
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const lines = geometry.type === "LineString" ? [geometry.coordinates] : geometry.coordinates;
  let low = Infinity, high = -Infinity, distance = 0, gaps = false;
  const points = [];
  for (const line of lines) {
    let previous;
    for (const point of line) {
      if (previous) distance += L.latLng(point[1], point[0]).distanceTo([previous[1], previous[0]]);
      const z = point[2];
      if (Number.isFinite(z)) {
        low = Math.min(low, z);
        high = Math.max(high, z);
        points.push([distance, z, Number.isFinite(previous?.[2])]);
      } else gaps = true;
      previous = point;
    }
  }
  const available = distance > 0 && high > low;
  canvas.hidden = !available;
  $("#profile-range").textContent = available
    ? `Elevation ${Math.round(low)}–${Math.round(high)} m over ${(distance / 1000).toFixed(2)} km${gaps ? " · incomplete" : ""}`
    : "No reliable elevation profile";
  if (!available) return;
  ctx.beginPath();
  for (const [metres, z, connected] of points) {
    const x = metres / distance * canvas.width;
    const y = 5 + (high - z) / (high - low) * (canvas.height - 10);
    if (connected) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.strokeStyle = "#dfff51";
  ctx.lineWidth = 3;
  ctx.stroke();
}

form.addEventListener("input", (event) => {
  setDirty(true);
  const field = event.target.name === "season" ? "recommended_seasons" : event.target.name;
  if (state.detail?.fields.includes(field)) renderField(field);
});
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
$("#open-public").addEventListener("click", async () => {
  if (!state.currentSlug) return;
  try {
    const response = await deskFetch(`/routes/${encodeURIComponent(state.currentSlug)}.gpx`);
    if (!response.ok) throw new Error("Cannot open GPX.");
    const url = URL.createObjectURL(await response.blob());
    window.open(url, "_blank", "noopener");
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (error) { toast(error.message, true); }
});
$("#open-add").addEventListener("click", () => { if (confirmLeave()) $("#add-dialog").showModal(); });
$("#cancel-add").addEventListener("click", () => $("#add-dialog").close());
$("#add-form").addEventListener("submit", importTrail);
document.addEventListener("keydown", (event) => {
  if (document.body.inert || document.body.classList.contains("locked")) return;
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") { event.preventDefault(); saveTrail(); }
});
window.addEventListener("beforeunload", (event) => { if (state.dirty) { event.preventDefault(); event.returnValue = ""; } });

$("#sign-in").addEventListener("submit", async event => {
  event.preventDefault();
  const button = event.currentTarget.querySelector("button");
  button.disabled = true;
  $("#login-error").textContent = "";
  try {
    if ($("#password").value) authorization = "Basic " + btoa("admin:" + $("#password").value.trim());
    $("#password").value = "";
    await refreshTrails();
    let savedSlug;
    try {
      savedSlug = localStorage.getItem("review-position");
    } catch {
      savedSlug = null;
    }
    const resume = state.trails.find(t => t.slug === savedSlug);
    $("#status-filter").value = resume?.status || "needs_review";
    applyFilters();
    sessionStorage.setItem("desk", authorization);
    document.body.classList.remove("locked");
    if (state.dirty) return; // Reauthentication must preserve edits after a service restart.
    const first = resume || state.visible[0] || state.trails[0];
    if (first) await selectTrail(first.slug, true);
  } catch (error) {
    $("#login-error").textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

if (sessionStorage.getItem("desk")) {
  authorization = sessionStorage.getItem("desk");
  $("#sign-in").dispatchEvent(new Event("submit", { cancelable: true }));
}
