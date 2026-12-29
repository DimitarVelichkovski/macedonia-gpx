"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import AdminRouteMap from "./AdminRouteMap";
import LegacyLibraryImport from "./LegacyLibraryImport";
import styles from "./AdminDashboard.module.css";

type User = { login: string; role: "owner" | "reviewer" };
type Metadata = {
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
type TrailListItem = {
  id: string;
  slug: string;
  name: string;
  region: string;
  mountain: string;
  status: "needs_review" | "approved" | "rejected" | "archived";
  revision: number;
  updated_at: string;
  has_gpx: number;
  has_geojson: number;
};
type FieldReview = {
  field_name: keyof Metadata;
  status: "verified" | "needs_review";
  sources: { label: string; url: string }[];
  note: string;
  reviewer_login: string;
  revision: number;
  current: boolean;
  updated_at: string;
};
type TrailDetail = {
  id: string;
  slug: string;
  status: TrailListItem["status"];
  revision: number;
  updated_at: string;
  metadata: Metadata;
  fields: FieldReview[];
  missing: string[];
  files: { gpx: boolean; geojson: boolean };
  geometry_warning: boolean;
  comments: { id: number; author_login: string; body: string; created_at: string }[];
  history: {
    id: number; revision: number; actor_login: string; action: string;
    before_json: string | null; after_json: string | null; note: string; created_at: string;
  }[];
};
type PrivateSourceFile = { filename: "REVIEW.md" | "suggestions.json" | "route.geojson"; size: number };

const reviewableFields: { key: keyof Metadata; label: string }[] = [
  { key: "name", label: "Trail name" },
  { key: "region", label: "Region" },
  { key: "mountain", label: "Mountain" },
  { key: "description", label: "Description" },
  { key: "physical_difficulty", label: "Physical difficulty" },
  { key: "technical_difficulty", label: "Technical difficulty" },
  { key: "winter_difficulty", label: "Winter difficulty" },
  { key: "winter_conditions", label: "Winter conditions" },
  { key: "water", label: "Water" },
  { key: "access", label: "Access" },
  { key: "parking", label: "Parking" },
  { key: "markings", label: "Markings" },
  { key: "nearby_huts", label: "Nearby huts" },
  { key: "hazards", label: "Hazards" },
  { key: "recommended_seasons", label: "Recommended seasons" },
  { key: "sources", label: "Trail sources" },
  { key: "license", label: "Licence" },
  { key: "permission_evidence", label: "Permission evidence" },
  { key: "attribution", label: "Required attribution" },
];

const textFields: { key: keyof Metadata; label: string; rows?: number }[] = [
  { key: "name", label: "Public trail name" },
  { key: "region", label: "Region" },
  { key: "mountain", label: "Mountain" },
  { key: "municipality", label: "Municipality" },
  { key: "nearest_settlement", label: "Nearest settlement" },
  { key: "national_park", label: "National park" },
  { key: "description", label: "Description", rows: 4 },
  { key: "winter_conditions", label: "Winter conditions", rows: 3 },
  { key: "water", label: "Water", rows: 3 },
  { key: "access", label: "Access", rows: 3 },
  { key: "parking", label: "Parking", rows: 3 },
  { key: "markings", label: "Markings", rows: 3 },
  { key: "nearby_huts", label: "Nearby huts", rows: 2 },
  { key: "review_notes", label: "Private review notes", rows: 3 },
];

const seasons: Metadata["recommended_seasons"] = ["spring", "summer", "autumn", "winter"];

function emptyMetadata(name: string): Metadata {
  return {
    name, region: "", mountain: "", municipality: "", nearest_settlement: "", national_park: "",
    description: "", physical_difficulty: "unknown", technical_difficulty: "unknown",
    winter_difficulty: "unknown", winter_conditions: "", water: "", access: "", parking: "",
    markings: "", nearby_huts: "", hazards: [], recommended_seasons: [], review_notes: "",
    source_url: "", source_date: "", license: "", permission_evidence: "", attribution: "",
    rights_confirmed: false, sources: [],
  };
}

function displayValue(value: unknown): string {
  if (Array.isArray(value)) return value.join(", ") || "Not recorded";
  if (typeof value === "boolean") return value ? "Confirmed" : "Not confirmed";
  if (typeof value === "string") return value.replaceAll("_", " ") || "Not recorded";
  return "Not recorded";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof payload === "object" && payload !== null && "error" in payload &&
      typeof payload.error === "string" ? payload.error : `Request failed (${response.status}).`;
    const error = new Error(message);
    Object.assign(error, { status: response.status, payload });
    throw error;
  }
  return payload as T;
}

function prettyDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? value : date.toLocaleString();
}

export default function AdminDashboard() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [isError, setIsError] = useState(false);
  const [trails, setTrails] = useState<TrailListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [direction, setDirection] = useState("asc");
  const [reloadCounter, setReloadCounter] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<TrailDetail | null>(null);
  const [draft, setDraft] = useState<Metadata | null>(null);
  const [sourceFiles, setSourceFiles] = useState<PrivateSourceFile[]>([]);
  const [sourceFileError, setSourceFileError] = useState("");
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ current_trail_id: string | null; updated_at: string | null }>({
    current_trail_id: null, updated_at: null,
  });
  const [progressLoaded, setProgressLoaded] = useState(false);
  const [comment, setComment] = useState("");
  const [field, setField] = useState<keyof Metadata>("name");
  const [fieldNote, setFieldNote] = useState("");
  const [referenceLabel, setReferenceLabel] = useState("");
  const [referenceUrl, setReferenceUrl] = useState("");
  const [users, setUsers] = useState<{ login: string; role: string; active: number; created_at: string }[]>([]);
  const [showUsers, setShowUsers] = useState(false);
  const [newTrailOpen, setNewTrailOpen] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [newTrailName, setNewTrailName] = useState("");
  const [newTrailSlug, setNewTrailSlug] = useState("");

  const dirty = Boolean(draft && detail && JSON.stringify(draft) !== JSON.stringify(detail.metadata));
  const reviewedCount = trails.filter((trail) => trail.status === "approved").length;
  const progressPercent = total ? Math.round(reviewedCount / total * 100) : 0;
  const currentFieldReview = detail?.fields.find((entry) => entry.field_name === field);

  const showMessage = useCallback((message: string, error = false) => {
    setNotice(message);
    setIsError(error);
  }, []);

  useEffect(() => {
    let active = true;
    request<{ user: User }>("/api/auth/session").then((payload) => {
      if (!active) return;
      setUser(payload.user);
    }).catch((error: unknown) => {
      if (!active) return;
      if (!(error instanceof Error) || !("status" in error) || error.status !== 401) {
        showMessage(error instanceof Error ? error.message : "Sign-in could not be checked.", true);
      }
    }).finally(() => {
      if (active) setAuthChecked(true);
    });
    return () => { active = false; };
  }, [showMessage]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    const timer = window.setTimeout(() => {
      request<{ trails: TrailListItem[]; total: number }>("/api/admin/trails/search", {
        method: "POST",
        body: JSON.stringify({
          q: search.trim(),
          status: statusFilter,
          sort,
          direction,
          limit: 50,
          offset,
        }),
      }).then((payload) => {
        if (!active) return;
        setTrails(payload.trails);
        setTotal(payload.total);
      }).catch((error: unknown) => {
        if (active) showMessage(error instanceof Error ? error.message : "The trail list could not be loaded.", true);
      });
    }, search ? 180 : 0);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [user, search, statusFilter, sort, direction, offset, reloadCounter, showMessage]);

  useEffect(() => {
    if (!user) return;
    request<{ progress: { current_trail_id: string | null; updated_at: string | null } }>("/api/admin/progress")
      .then(({ progress: saved }) => setProgress(saved))
      .catch((error: unknown) => showMessage(error instanceof Error ? error.message : "Review progress could not be loaded.", true))
      .finally(() => setProgressLoaded(true));
  }, [user, showMessage]);

  const selectTrail = useCallback(async (id: string, force = false) => {
    if (!force && dirty && !window.confirm("Discard unsaved trail edits?")) return;
    setBusy(true);
    try {
      const response = await request<{ trail: TrailDetail }>(`/api/admin/trails/${encodeURIComponent(id)}`);
      setSelectedId(id);
      setDetail(response.trail);
      setDraft(response.trail.metadata);
      setSourceFiles([]);
      setSourceFileError("");
      try {
        const sourceResponse = await request<{ sources: PrivateSourceFile[] }>(
          `/api/admin/trails/${encodeURIComponent(id)}/source-files`,
        );
        setSourceFiles(sourceResponse.sources);
      } catch (sourceError) {
        setSourceFileError(sourceError instanceof Error
          ? sourceError.message
          : "Legacy source files could not be loaded.");
      }
      setFieldNote("");
      setReferenceLabel("");
      setReferenceUrl("");
      setProgress((prior) => ({ ...prior, current_trail_id: id }));
      await request("/api/admin/progress", {
        method: "PUT",
        body: JSON.stringify({ id }),
      });
      showMessage("");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Trail could not be opened.", true);
    } finally {
      setBusy(false);
    }
  }, [dirty, showMessage]);

  useEffect(() => {
    if (!user || !progressLoaded || selectedId || !trails.length) return;
    const resumeId = progress.current_trail_id && trails.some((trail) => trail.id === progress.current_trail_id)
      ? progress.current_trail_id
      : trails[0].id;
    const timer = window.setTimeout(() => { void selectTrail(resumeId, true); }, 0);
    return () => window.clearTimeout(timer);
  }, [user, trails, progressLoaded, progress.current_trail_id, selectedId, selectTrail]);

  function updateDraft<K extends keyof Metadata>(key: K, value: Metadata[K]) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  async function saveTrail(event?: FormEvent) {
    event?.preventDefault();
    if (!detail || !draft) return;
    setBusy(true);
    try {
      const response = await request<{ trail: TrailDetail }>(`/api/admin/trails/${encodeURIComponent(detail.id)}`, {
        method: "PUT",
        body: JSON.stringify({ revision: detail.revision, metadata: draft }),
      });
      setDetail(response.trail);
      setDraft(response.trail.metadata);
      setReloadCounter((count) => count + 1);
      showMessage("Trail changes saved.");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Trail changes could not be saved.", true);
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(action: "approve" | "reject" | "archive" | "restore") {
    if (!detail || dirty) {
      showMessage("Save trail changes before changing review status.", true);
      return;
    }
    const note = action === "reject" ? window.prompt("Why is this trail being rejected?")?.trim() ?? "" : "";
    if (action === "reject" && !note) return;
    if (action === "archive" && !window.confirm("Archive this trail from the review queue?")) return;
    setBusy(true);
    try {
      const response = await request<{ trail: TrailDetail }>(
        `/api/admin/trails/${encodeURIComponent(detail.id)}/actions/${action}`,
        { method: "POST", body: JSON.stringify({ revision: detail.revision, note }) },
      );
      setDetail(response.trail);
      setDraft(response.trail.metadata);
      setReloadCounter((count) => count + 1);
      showMessage(action === "approve" ? "Approved for review completion only; nothing was published." : `Trail ${action}d.`);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : `Trail could not be ${action}d.`, true);
    } finally {
      setBusy(false);
    }
  }

  async function reviewField(event: FormEvent) {
    event.preventDefault();
    if (!detail) return;
    const sources = referenceUrl.trim() ? [{ label: referenceLabel.trim(), url: referenceUrl.trim() }] : [];
    if (sources.length && !sources[0].label) {
      showMessage("Add a label for the field reference.", true);
      return;
    }
    setBusy(true);
    try {
      const response = await request<{ trail: TrailDetail }>(
        `/api/admin/trails/${encodeURIComponent(detail.id)}/fields/${encodeURIComponent(field)}`,
        {
          method: "PUT",
          body: JSON.stringify({
            status: "verified",
            revision: currentFieldReview?.revision ?? 0,
            note: fieldNote.trim(),
            sources,
          }),
        },
      );
      setDetail(response.trail);
      setDraft(response.trail.metadata);
      setFieldNote("");
      setReferenceLabel("");
      setReferenceUrl("");
      showMessage("Field verification saved with its source evidence.");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Field verification could not be saved.", true);
    } finally {
      setBusy(false);
    }
  }

  async function addComment(event: FormEvent) {
    event.preventDefault();
    if (!detail || !comment.trim()) return;
    setBusy(true);
    try {
      const response = await request<{ trail: TrailDetail }>(
        `/api/admin/trails/${encodeURIComponent(detail.id)}/comments`,
        { method: "POST", body: JSON.stringify({ body: comment }) },
      );
      setDetail(response.trail);
      setComment("");
      showMessage("Comment added to the private review history.");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Comment could not be saved.", true);
    } finally {
      setBusy(false);
    }
  }

  async function createTrail(event: FormEvent) {
    event.preventDefault();
    const name = newTrailName.trim();
    const slug = newTrailSlug.trim();
    if (!name || !slug) return;
    setBusy(true);
    try {
      const response = await request<{ trail: TrailDetail }>("/api/admin/trails", {
        method: "POST",
        body: JSON.stringify({ slug, metadata: emptyMetadata(name) }),
      });
      setNewTrailOpen(false);
      setNewTrailName("");
      setNewTrailSlug("");
      setReloadCounter((count) => count + 1);
      await selectTrail(response.trail.id, true);
      showMessage("New private review draft created. Attachments are unavailable until private storage is approved.");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Trail draft could not be created.", true);
    } finally {
      setBusy(false);
    }
  }

  async function loadUsers() {
    try {
      const response = await request<{ users: typeof users }>("/api/admin/users");
      setUsers(response.users);
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Reviewer list could not be loaded.", true);
    }
  }

  async function revokeReviewer(login: string) {
    if (!window.confirm(`Revoke reviewer access for ${login}?`)) return;
    setBusy(true);
    try {
      await request(`/api/admin/users/${encodeURIComponent(login)}`, { method: "DELETE" });
      await loadUsers();
      showMessage("Reviewer access revoked.");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Reviewer access could not be revoked.", true);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    try {
      await request("/api/auth/logout", { method: "POST", body: "{}" });
      window.location.assign("/admin/");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Sign-out could not be completed.", true);
    }
  }

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = await request<{ user: User }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ password }),
      });
      setPassword("");
      setUser(payload.user);
      showMessage("");
    } catch (error) {
      showMessage(error instanceof Error ? error.message : "Sign-in could not be completed.", true);
    } finally {
      setBusy(false);
    }
  }

  if (!authChecked) return <main className={styles.dashboard}><p className={styles.empty}>Checking private session…</p></main>;
  if (!user) {
    return <main className={styles.dashboard}>
      <section className={styles.login}>
        <p className={styles.eyebrow}>MACEDONIA TRAILS · PRIVATE</p>
        <h1>Trail administration</h1>
        <p>Enter the 32+ character preview password configured by the owner.</p>
        {notice && <p className={`${styles.notice} ${isError ? styles.noticeError : ""}`} role="alert">{notice}</p>}
        <form className={styles.form} onSubmit={(event) => void login(event)}>
          <label className={styles.field}>
            <span>Admin password</span>
            <input autoComplete="current-password" type="password" maxLength={256} value={password}
              onChange={(event) => setPassword(event.target.value)} required />
          </label>
          <button className={styles.button} type="submit" disabled={busy}>Sign in</button>
        </form>
      </section>
    </main>;
  }

  const currentListEntry = trails.find((trail) => trail.id === selectedId);
  const hasChanges = dirty;

  return <main className={styles.dashboard}>
    <header className={styles.header}>
      <div className={styles.brand}>MACEDONIA TRAILS · PRIVATE REVIEW</div>
      <div className={styles.identity}>
        <span>{user.login} · {user.role}</span>
        <button type="button" className={`${styles.button} ${styles.secondary}`} onClick={logout}>Sign out</button>
      </div>
    </header>

    <div className={styles.layout}>
      <aside className={styles.queue} aria-label="Trail library">
        <div className={styles.queueHeader}>
          <div className={styles.panelHeader}>
            <div>
              <p className={styles.eyebrow}>REVIEW PROGRESS</p>
              <h2 className={styles.title}>{total ? `${progressPercent}%` : "—"}</h2>
            </div>
            <button type="button" className={`${styles.button} ${styles.secondary}`} onClick={() => setNewTrailOpen((open) => !open)}>New draft</button>
          </div>
          <div className={styles.progress} aria-label={`${progressPercent}% approved`}><span style={{ width: `${progressPercent}%` }} /></div>
          <p className={styles.subtle}>{total} trails · {reviewedCount} approved · {total - reviewedCount} remaining</p>
          {progress.updated_at && <p className={styles.subtle}>Saved {prettyDate(progress.updated_at)}</p>}
          {newTrailOpen && <form className={styles.fieldVerifyForm} onSubmit={createTrail}>
            <label className={styles.fieldLabel}>Trail name
              <input className={styles.control} value={newTrailName} onChange={(event) => setNewTrailName(event.target.value)} required maxLength={160} />
            </label>
            <label className={styles.fieldLabel}>URL slug
              <input className={styles.control} value={newTrailSlug} onChange={(event) => setNewTrailSlug(event.target.value)} required pattern="[a-z0-9]+(?:-[a-z0-9]+)*" maxLength={100} />
            </label>
            <button className={styles.button} disabled={busy}>Create private draft</button>
          </form>}
          <div className={styles.filters}>
            <label className={styles.filterLabel}>Search
              <input className={styles.control} type="search" value={search} onChange={(event) => { setSearch(event.target.value); setOffset(0); }} placeholder="Name, region, mountain…" />
            </label>
            <label className={styles.filterLabel}>Status
              <select className={styles.select} value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setOffset(0); }}>
                <option value="all">All trails</option>
                <option value="needs_review">Needs review</option>
                <option value="approved">Approved</option>
                <option value="rejected">Rejected</option>
                <option value="archived">Archived</option>
              </select>
            </label>
            <label className={styles.filterLabel}>Sort by
              <select className={styles.select} value={sort} onChange={(event) => setSort(event.target.value)}>
                <option value="name">Name</option>
                <option value="updated">Recently changed</option>
                <option value="status">Status</option>
              </select>
            </label>
            <label className={styles.filterLabel}>Direction
              <select className={styles.select} value={direction} onChange={(event) => setDirection(event.target.value)}>
                <option value="asc">Ascending</option>
                <option value="desc">Descending</option>
              </select>
            </label>
          </div>
        </div>
        <div className={styles.list} aria-live="polite">
          {!trails.length && <p className={styles.empty}>No trails match this view.</p>}
          {trails.map((trail) => <button key={trail.id} type="button"
            className={`${styles.trailButton} ${selectedId === trail.id ? styles.trailButtonActive : ""}`}
            onClick={() => void selectTrail(trail.id)}>
            <span>
              <span className={styles.trailName}>{trail.name}</span>
              <span className={styles.trailMeta}>{trail.region || "Region pending"} · {trail.slug}</span>
              <span className={styles.trailMeta}>GPX {trail.has_gpx ? "ready" : "missing"} · Map {trail.has_geojson ? "ready" : "missing"}</span>
            </span>
            <span className={`${styles.badge} ${trail.status === "rejected" ? styles.badgeRejected : trail.status === "archived" ? styles.badgeArchived : ""}`}>
              {trail.status.replaceAll("_", " ")}
            </span>
          </button>)}
        </div>
        <div className={styles.pagination}>
          <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Previous</button>
          <span className={styles.subtle}>{total ? `${offset + 1}–${Math.min(offset + trails.length, total)} of ${total}` : "0 trails"}</span>
          <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={offset + trails.length >= total} onClick={() => setOffset(offset + 50)}>Next</button>
        </div>
      </aside>

      <section className={styles.workspace}>
        {notice && <p className={`${styles.notice} ${isError ? styles.noticeError : ""}`} role={isError ? "alert" : "status"}>{notice}</p>}
        {showUsers && user.role === "owner" && <section className={styles.panel}>
          <div className={styles.panelHeader}>
            <div>
              <p className={styles.eyebrow}>OWNER ONLY</p>
              <h2 className={styles.sectionTitle}>Reviewer accounts</h2>
              <p className={styles.sectionCopy}>Individual reviewer sign-in is unavailable in owner-password mode.</p>
            </div>
            <button type="button" className={`${styles.button} ${styles.secondary}`} onClick={() => setShowUsers(false)}>Close</button>
          </div>
          <ul className={styles.userList}>
            {users.map((item) => <li className={styles.userItem} key={item.login}>
              <span>{item.login} · {item.role} · {item.active ? "active" : "revoked"}</span>
              {item.role === "reviewer" && item.active === 1 && <button className={`${styles.button} ${styles.danger}`} onClick={() => void revokeReviewer(item.login)}>Revoke</button>}
            </li>)}
          </ul>
        </section>}

        {user.role === "owner" && !showUsers && <div>
          <button type="button" className={`${styles.button} ${styles.secondary}`} onClick={() => { setShowUsers(true); void loadUsers(); }}>Review existing reviewer accounts</button>
          <button type="button" className={`${styles.button} ${styles.secondary}`}
            onClick={() => setShowImport((open) => !open)}>
            {showImport ? "Close library import" : "Import local library"}
          </button>
        </div>}
        {showImport && user.role === "owner" && <LegacyLibraryImport
          onComplete={() => setReloadCounter((count) => count + 1)} />}

        {!detail || !draft ? <section className={styles.panel}><p className={styles.empty}>Select a trail to resume its review.</p></section> : <>
          <div className={styles.workspaceHeading}>
            <div>
              <p className={styles.eyebrow}>TRAIL {trails.findIndex((trail) => trail.id === selectedId) + offset + 1} OF {total}</p>
              <h1 className={styles.title}>{draft.name || detail.slug}</h1>
              <p className={styles.subtle}>{detail.slug} · {detail.status.replaceAll("_", " ")} · revision {detail.revision}</p>
            </div>
            <div className={styles.actions}>
              <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={!detail.files.gpx} onClick={() => window.open(`/api/admin/trails/${encodeURIComponent(detail.id)}/files/gpx`, "_blank", "noopener,noreferrer")}>Private GPX</button>
              <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={!detail.files.geojson} onClick={() => window.open(`/api/admin/trails/${encodeURIComponent(detail.id)}/files/geojson`, "_blank", "noopener,noreferrer")}>Private GeoJSON</button>
              <button type="button" className={styles.button} disabled={busy || !hasChanges || detail.status === "archived"} onClick={() => void saveTrail()}>Save edits</button>
            </div>
          </div>

          {(sourceFiles.length > 0 || sourceFileError) && <section className={styles.panel}>
            <h2 className={styles.sectionTitle}>Original private review files</h2>
            <p className={styles.sectionCopy}>Preserved source files are downloadable for reference and are never treated as verified edits.</p>
            {sourceFileError
              ? <p className={`${styles.notice} ${styles.noticeError}`} role="alert">{sourceFileError}</p>
              : <div className={styles.actions}>
                {sourceFiles.map((source) => <a
                  className={`${styles.button} ${styles.secondary}`}
                  href={`/api/admin/trails/${encodeURIComponent(detail.id)}/source-files/${encodeURIComponent(source.filename)}`}
                  download={source.filename}
                  key={source.filename}
                >{source.filename === "route.geojson" ? "Original route.geojson (pre-repair)" : source.filename} · {(source.size / 1024).toFixed(1)} KB</a>)}
              </div>}
          </section>}

          <section className={styles.panel}>
            <div className={styles.panelHeader}>
              <div><h2 className={styles.sectionTitle}>Review status</h2><p className={styles.sectionCopy}>Approval stays private and never publishes a trail.</p></div>
              <span className={`${styles.badge} ${detail.status === "rejected" ? styles.badgeRejected : detail.status === "archived" ? styles.badgeArchived : ""}`}>{detail.status.replaceAll("_", " ")}</span>
            </div>
            {detail.missing.length > 0 && <ul className={styles.subtle}>{detail.missing.map((item) => <li key={item}>{item}</li>)}</ul>}
            <div className={styles.actions}>
              {detail.status !== "archived" && detail.status !== "approved" && <button className={styles.button} disabled={busy || dirty || detail.missing.length > 0} onClick={() => void changeStatus("approve")}>Approve review</button>}
              {detail.status !== "archived" && <button className={`${styles.button} ${styles.danger}`} disabled={busy || dirty} onClick={() => void changeStatus("reject")}>Reject</button>}
              {detail.status !== "archived" && <button className={`${styles.button} ${styles.secondary}`} disabled={busy || dirty} onClick={() => void changeStatus("archive")}>Archive</button>}
              {detail.status === "archived" && <button className={styles.button} disabled={busy} onClick={() => void changeStatus("restore")}>Restore to review</button>}
            </div>
          </section>

          <AdminRouteMap key={detail.id} trailId={detail.id} available={detail.files.geojson && !detail.geometry_warning}
            geometryWarning={detail.geometry_warning} />

          <form className={styles.panel} onSubmit={saveTrail}>
            <div className={styles.panelHeader}>
              <div><h2 className={styles.sectionTitle}>Trail information</h2><p className={styles.sectionCopy}>Edits are private. A stale revision is rejected rather than overwriting another reviewer.</p></div>
              <span className={styles.subtle}>{hasChanges ? "Unsaved changes" : "Saved"}</span>
            </div>
            <div className={styles.formGrid}>
              {textFields.map(({ key, label, rows }) => <label className={styles.fieldLabel} key={key}>{label}
                {rows ? <textarea className={styles.controlArea} rows={rows}
                  value={String(draft[key])}
                  disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft(key, event.target.value as Metadata[typeof key])} />
                  : <input className={styles.control} value={String(draft[key])}
                    disabled={detail.status === "archived"}
                    onChange={(event) => updateDraft(key, event.target.value as Metadata[typeof key])} />}
              </label>)}
            </div>

            <span className={styles.groupLabel}>Difficulty dimensions · independent ratings</span>
            <p className={styles.sectionCopy}>Rate winter conditions separately from physical effort and snow-free technical terrain.</p>
            <div className={styles.difficultyGrid}>
              <label className={styles.fieldLabel}>Physical difficulty
                <select className={styles.select} value={draft.physical_difficulty} disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft("physical_difficulty", event.target.value as Metadata["physical_difficulty"])}>
                  {["unknown", "easy", "moderate", "hard", "very_hard"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
                </select>
              </label>
              <label className={styles.fieldLabel}>Technical difficulty · snow-free
                <select className={styles.select} value={draft.technical_difficulty} disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft("technical_difficulty", event.target.value as Metadata["technical_difficulty"])}>
                  {["unknown", "T1", "T2", "T3", "T4", "T5", "T6"].map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
              <label className={styles.fieldLabel}>Winter difficulty
                <select className={styles.select} value={draft.winter_difficulty} disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft("winter_difficulty", event.target.value as Metadata["winter_difficulty"])}>
                  {["unknown", "easy", "moderate", "hard", "very_hard"].map((item) => <option key={item} value={item}>{item.replaceAll("_", " ")}</option>)}
                </select>
              </label>
            </div>
            <label className={styles.fieldLabel}>Hazards · one per line
              <textarea className={styles.controlArea} rows={4} value={draft.hazards.join("\n")} disabled={detail.status === "archived"}
                onChange={(event) => updateDraft("hazards", event.target.value.split("\n").map((item) => item.trim()).filter(Boolean))} />
            </label>
            <fieldset>
              <legend className={styles.groupLabel}>Recommended seasons</legend>
              <div className={styles.seasonList}>{seasons.map((season) => <label key={season}>
                <input className={styles.check} type="checkbox" checked={draft.recommended_seasons.includes(season)} disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft("recommended_seasons", event.target.checked
                    ? [...draft.recommended_seasons, season]
                    : draft.recommended_seasons.filter((value) => value !== season))} />
                {season}
              </label>)}</div>
            </fieldset>

            <span className={styles.groupLabel}>Rights and public trail sources</span>
            <div className={styles.formGrid}>
              <label className={styles.fieldLabel}>Primary source URL
                <input className={styles.control} type="url" value={draft.source_url} disabled={detail.status === "archived"} onChange={(event) => updateDraft("source_url", event.target.value)} />
              </label>
              <label className={styles.fieldLabel}>Source date
                <input className={styles.control} type="date" value={draft.source_date} disabled={detail.status === "archived"} onChange={(event) => updateDraft("source_date", event.target.value)} />
              </label>
              <label className={styles.fieldLabel}>Licence
                <select className={styles.select} value={draft.license} disabled={detail.status === "archived"} onChange={(event) => updateDraft("license", event.target.value)}>
                  <option value="">Not confirmed</option>
                  {["own work", "author consent", "CC0", "CC BY 4.0"].map((item) => <option key={item}>{item}</option>)}
                </select>
              </label>
              <label className={styles.fieldLabel}>Permission evidence
                <textarea className={styles.controlArea} rows={3} value={draft.permission_evidence} disabled={detail.status === "archived"} onChange={(event) => updateDraft("permission_evidence", event.target.value)} />
              </label>
              <label className={styles.fieldLabel}>Required attribution
                <textarea className={styles.controlArea} rows={2} value={draft.attribution} disabled={detail.status === "archived"} onChange={(event) => updateDraft("attribution", event.target.value)} />
              </label>
            </div>
            <label className={styles.right}>
              <input className={styles.check} type="checkbox" checked={draft.rights_confirmed} disabled={detail.status === "archived"}
                onChange={(event) => updateDraft("rights_confirmed", event.target.checked)} />
              Publication rights confirmed (not a publish action)
            </label>

            <span className={styles.groupLabel}>Source references</span>
            <p className={styles.sectionCopy}>Only trail-specific sources belong here. Permission evidence and rights are checked separately.</p>
            {draft.sources.map((source, index) => <div className={styles.sourceRow} key={`source-${index}`}>
              <label className={styles.fieldLabel}>Label
                <input className={styles.control} value={source.label} disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft("sources", draft.sources.map((item, itemIndex) => itemIndex === index ? { ...item, label: event.target.value } : item))} />
              </label>
              <label className={styles.fieldLabel}>HTTPS URL
                <input className={styles.control} type="url" value={source.url} disabled={detail.status === "archived"}
                  onChange={(event) => updateDraft("sources", draft.sources.map((item, itemIndex) => itemIndex === index ? { ...item, url: event.target.value } : item))} />
              </label>
              <button type="button" className={`${styles.button} ${styles.danger} ${styles.sourceRemove}`} disabled={detail.status === "archived"}
                onClick={() => updateDraft("sources", draft.sources.filter((_, itemIndex) => itemIndex !== index))}>Remove source</button>
            </div>)}
            <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={detail.status === "archived"}
              onClick={() => updateDraft("sources", [...draft.sources, { label: "", url: "" }])}>Add source</button>
            <div className={styles.actions}>
              <button className={styles.button} disabled={busy || !hasChanges || detail.status === "archived"}>Save changes</button>
              <button type="button" className={`${styles.button} ${styles.secondary}`} disabled={busy || !hasChanges} onClick={() => setDraft(detail.metadata)}>Discard edits</button>
            </div>
          </form>

          <section className={styles.panel}>
            <h2 className={styles.sectionTitle}>Field verification and references</h2>
            <p className={styles.sectionCopy}>Verification records the current saved value. Saving changed trail data makes that evidence stale until reviewed again.</p>
            <div className={styles.fieldReviewList}>
              {reviewableFields.map(({ key, label }) => {
                const review = detail.fields.find((item) => item.field_name === key);
                const current = review?.status === "verified" && review.current;
                return <div className={styles.fieldReview} key={key}>
                  <div className={styles.fieldReviewHeader}>
                    <span className={styles.fieldName}>{label}</span>
                    <span className={current ? styles.verified : styles.unverified}>{current ? `Verified by ${review.reviewer_login}` : "Needs verification"}</span>
                  </div>
                  <p className={styles.subtle}>{displayValue(draft[key])}</p>
                  {review?.note && <p className={styles.subtle}>{review.note}</p>}
                  {Boolean(review?.sources.length) && <ul className={styles.referenceList}>{review?.sources.map((source) =>
                    <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.label}</a></li>)}</ul>}
                </div>;
              })}
            </div>
            <form className={styles.fieldVerifyForm} onSubmit={reviewField}>
              <h3 className={styles.sectionTitle}>Verify a saved field</h3>
              <label className={styles.fieldLabel}>Field
                <select className={styles.select} value={field} onChange={(event) => setField(event.target.value as keyof Metadata)}>
                  {reviewableFields.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
                </select>
              </label>
              <label className={styles.fieldLabel}>Reviewer observation or evidence note
                <textarea className={styles.controlArea} value={fieldNote} onChange={(event) => setFieldNote(event.target.value)} maxLength={2000} />
              </label>
              <div className={styles.sourceFields}>
                <label className={styles.fieldLabel}>Reference label
                  <input className={styles.control} value={referenceLabel} onChange={(event) => setReferenceLabel(event.target.value)} maxLength={160} />
                </label>
                <label className={styles.fieldLabel}>Reference URL · HTTPS
                  <input className={styles.control} type="url" value={referenceUrl} onChange={(event) => setReferenceUrl(event.target.value)} maxLength={2048} />
                </label>
              </div>
              <button className={styles.button} disabled={busy || dirty || detail.status === "archived"}>Save verification</button>
            </form>
          </section>

          <section className={styles.panel}>
            <h2 className={styles.sectionTitle}>Reviewer comments</h2>
            <div className={styles.comments}>
              {detail.comments.map((item) => <article className={styles.commentItem} key={item.id}>
                <div className={styles.commentHead}><strong>{item.author_login}</strong><time className={styles.subtle}>{prettyDate(item.created_at)}</time></div>
                <p className={styles.commentText}>{item.body}</p>
              </article>)}
              {!detail.comments.length && <p className={styles.empty}>No comments yet.</p>}
            </div>
            <form className={styles.commentForm} onSubmit={addComment}>
              <label className={styles.fieldLabel}>Add private comment
                <textarea className={styles.controlArea} value={comment} onChange={(event) => setComment(event.target.value)} maxLength={4000} required />
              </label>
              <button className={styles.button} disabled={busy}>Add comment</button>
            </form>
          </section>

          <section className={styles.panel}>
            <h2 className={styles.sectionTitle}>Change history</h2>
            <ol className={styles.historyList}>
              {detail.history.map((item) => <li className={styles.historyItem} key={item.id}>
                <div className={styles.historyHead}>
                  <strong>{item.action.replaceAll("_", " ")} · {item.actor_login}</strong>
                  <time className={styles.subtle}>{prettyDate(item.created_at)}</time>
                </div>
                {item.note && <p className={styles.subtle}>{item.note}</p>}
                {(item.before_json || item.after_json) && <details>
                  <summary className={styles.subtle}>Recorded change</summary>
                  <pre>{JSON.stringify({
                    before: item.before_json ? JSON.parse(item.before_json) : null,
                    after: item.after_json ? JSON.parse(item.after_json) : null,
                  }, null, 2)}</pre>
                </details>}
              </li>)}
              {!detail.history.length && <li className={styles.empty}>No change history yet.</li>}
            </ol>
          </section>
          {currentListEntry?.status === "archived" && <p className={styles.subtle}>Archived records are read-only until restored.</p>}
        </>}
      </section>
    </div>
  </main>;
}
