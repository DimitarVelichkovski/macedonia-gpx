"use client";

import { useEffect, useRef, useState } from "react";
import {
  adaptLegacyMetadata,
  hasRepairableShortGeoJsonLine,
  isLegacyRouteGeoJson,
  repairLegacyGeoJsonFromGpx,
} from "../functions/_shared/legacy-import.ts";
import styles from "./AdminDashboard.module.css";

type AssetField = "metadata" | "generated" | "gpx" | "geojson" |
  "originalDraft" | "fieldReview" | "researchEvidence" | "reviewNotes" | "suggestions" | "originalGeojson";
type ImportEntry = {
  slug: string;
  assets: Partial<Record<AssetField, File>>;
  totalBytes: number;
  geometryWarning: boolean;
};
type ImportStatus = { slug: string; status: "new" | "imported" | "resumable" | "conflict" };
type LibraryAssetField = "importReport" | "reviewIndex" | "importReportJson" | "reviewIndexCsv";
type LibrarySourceFile = {
  filename: "IMPORT_REPORT.md" | "REVIEW_INDEX.md" | "import-report.json" | "review-index.csv";
  size: number;
};

const fileFields: Record<string, AssetField> = {
  "metadata.json": "metadata",
  "generated.json": "generated",
  "route.gpx": "gpx",
  "route.geojson": "geojson",
  "original-draft.json": "originalDraft",
  "field-review.json": "fieldReview",
  "research-evidence.json": "researchEvidence",
  "REVIEW.md": "reviewNotes",
  "suggestions.json": "suggestions",
};
const libraryFileFields: Record<string, LibraryAssetField> = {
  "IMPORT_REPORT.md": "importReport",
  "REVIEW_INDEX.md": "reviewIndex",
  "import-report.json": "importReportJson",
  "review-index.csv": "reviewIndexCsv",
};
const requiredLibraryFields: LibraryAssetField[] = [
  "importReport",
  "reviewIndex",
  "importReportJson",
  "reviewIndexCsv",
];
const requiredFields: AssetField[] = ["metadata", "generated", "gpx", "geojson"];
const ignoredSystemFiles = new Set([".DS_Store", "Thumbs.db"]);

function parseGpxSegments(gpxText: string): number[][][] | null {
  if (!gpxText.trim() || /<!DOCTYPE|<!ENTITY/i.test(gpxText)) return null;
  const document = new DOMParser().parseFromString(gpxText, "application/xml");
  if (document.getElementsByTagName("parsererror").length > 0 ||
      document.documentElement.localName !== "gpx") return null;

  const segments: number[][][] = [];
  let pointCount = 0;
  let segmentCount = 0;
  const appendPoints = (points: Element[]) => {
    segmentCount += 1;
    if (segmentCount > 1_000) return false;
    const positions: number[][] = [];
    for (const point of points) {
      const latitudeText = point.getAttribute("lat");
      const longitudeText = point.getAttribute("lon");
      if (latitudeText === null || !latitudeText.trim() ||
          longitudeText === null || !longitudeText.trim()) return false;
      const latitude = Number(latitudeText);
      const longitude = Number(longitudeText);
      if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
          latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) return false;
      const position = [longitude, latitude];
      const elevation = Array.from(point.children).find((element) => element.localName === "ele")?.textContent?.trim();
      if (elevation) {
        const parsedElevation = Number(elevation);
        if (Number.isFinite(parsedElevation)) position.push(parsedElevation);
      }
      positions.push(position);
      pointCount += 1;
      if (pointCount > 100_000) return false;
    }
    if (positions.length >= 2) segments.push(positions);
    return segments.length <= 1_000;
  };

  for (const track of Array.from(document.documentElement.children).filter((element) => element.localName === "trk")) {
    for (const segment of Array.from(track.children).filter((element) => element.localName === "trkseg")) {
      if (!appendPoints(Array.from(segment.children).filter((element) => element.localName === "trkpt"))) return null;
    }
  }
  for (const route of Array.from(document.documentElement.children).filter((element) => element.localName === "rte")) {
    if (!appendPoints(Array.from(route.children).filter((element) => element.localName === "rtept"))) return null;
  }
  return segments.length ? segments : null;
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = typeof payload === "object" && payload !== null && "error" in payload &&
      typeof payload.error === "string" ? payload.error : `Import request failed (${response.status}).`;
    throw new Error(message);
  }
  return payload as T;
}

function pilotBatch(entries: ImportEntry[]): ImportEntry[] {
  const ordered = [...entries].sort((left, right) =>
    left.totalBytes - right.totalBytes || left.slug.localeCompare(right.slug));
  const count = Math.min(10, ordered.length);
  if (count < 2) return ordered;
  const selected = new Set(ordered.filter((entry) =>
    entry.assets.originalGeojson || entry.geometryWarning).slice(0, count));
  for (let index = 0; index < count && selected.size < count; index += 1) {
    selected.add(ordered[Math.round(index * (ordered.length - 1) / (count - 1))]);
  }
  for (const entry of ordered) {
    if (selected.size >= count) break;
    selected.add(entry);
  }
  return ordered.filter((entry) => selected.has(entry));
}

export default function LegacyLibraryImport({ onComplete }: { onComplete: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[]>([]);
  const [entries, setEntries] = useState<ImportEntry[]>([]);
  const [libraryAssets, setLibraryAssets] = useState<Partial<Record<LibraryAssetField, File>>>({});
  const [librarySources, setLibrarySources] = useState<LibrarySourceFile[]>([]);
  const [libraryImported, setLibraryImported] = useState(false);
  const [libraryResumable, setLibraryResumable] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [serverImported, setServerImported] = useState(0);
  const [serverResumable, setServerResumable] = useState(0);
  const [pilotImported, setPilotImported] = useState(false);
  const [pilotValidated, setPilotValidated] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ completed: number; total: number } | null>(null);

  useEffect(() => {
    inputRef.current?.setAttribute("webkitdirectory", "");
    inputRef.current?.setAttribute("directory", "");
  }, []);

  async function refreshImportStatus(): Promise<void> {
    const response = await fetch("/api/admin/import/status", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const payload = await readJsonResponse<{ imported: number; resumable: number }>(response);
    setServerImported(payload.imported);
    setServerResumable(payload.resumable);
  }

  async function refreshLibraryStatus(): Promise<void> {
    const response = await fetch("/api/admin/import/library/status", {
      credentials: "same-origin",
      cache: "no-store",
    });
    const payload = await readJsonResponse<{
      imported: boolean;
      resumable: boolean;
      files: LibrarySourceFile[];
    }>(response);
    setLibraryImported(payload.imported);
    setLibraryResumable(payload.resumable);
    setLibrarySources(payload.files);
  }

  async function inspectFolder(): Promise<void> {
    setBusy(true);
    setError("");
    setMessage("");
    setPilotImported(false);
    setPilotValidated(false);
    try {
      const grouped = new Map<string, Partial<Record<AssetField, File>>>();
      const libraryFiles: Partial<Record<LibraryAssetField, File>> = {};
      for (const file of files) {
        const parts = file.webkitRelativePath.split("/");
        if (parts.length === 2) {
          if (ignoredSystemFiles.has(parts[1])) continue;
          const field = libraryFileFields[parts[1]];
          if (!field) throw new Error("The selected trails directory contains an unsupported root-level file.");
          if (libraryFiles[field]) throw new Error("The selected directory contains duplicate library source files.");
          libraryFiles[field] = file;
          continue;
        }
        if (parts.length !== 3 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(parts[1])) {
          throw new Error("Select the library's `trails` directory itself, not its parent.");
        }
        const field = fileFields[parts[2]];
        if (!field && ignoredSystemFiles.has(parts[2])) continue;
        if (!field) throw new Error("The selected library contains an unsupported file; nothing was imported.");
        const assets = grouped.get(parts[1]) ?? {};
        if (assets[field]) throw new Error("The selected directory contains duplicate files for a trail.");
        assets[field] = file;
        grouped.set(parts[1], assets);
      }
      if (requiredLibraryFields.some((field) => !libraryFiles[field])) {
        throw new Error("The selected library is missing a top-level report or review index file.");
      }
      try {
        JSON.parse(await libraryFiles.importReportJson!.text());
        await libraryFiles.importReport!.text();
        await libraryFiles.reviewIndex!.text();
        await libraryFiles.reviewIndexCsv!.text();
      } catch {
        throw new Error("A top-level library report or index file is malformed or unreadable.");
      }

      const found: ImportEntry[] = [];
      const invalid: string[] = [];
      for (const [slug, assets] of grouped) {
        if (requiredFields.some((field) => !assets[field])) {
          invalid.push(slug);
          continue;
        }
        let geometryWarning = false;
        try {
          const metadataValue: unknown = JSON.parse(await assets.metadata!.text());
          if (typeof metadataValue !== "object" || metadataValue === null ||
              !("slug" in metadataValue) || metadataValue.slug !== slug) {
            invalid.push(slug);
            continue;
          }
          if (!adaptLegacyMetadata(metadataValue)) {
            invalid.push(slug);
            continue;
          }
          const generatedValue: unknown = JSON.parse(await assets.generated!.text());
          if (typeof generatedValue !== "object" || generatedValue === null || Array.isArray(generatedValue)) {
            invalid.push(slug);
            continue;
          }
          for (const field of ["originalDraft", "fieldReview", "researchEvidence", "suggestions"] as const) {
            if (assets[field]) JSON.parse(await assets[field]!.text());
          }
          if (assets.reviewNotes) await assets.reviewNotes.text();
          const gpxSegments = parseGpxSegments(await assets.gpx!.text());
          if (!gpxSegments) {
            invalid.push(slug);
            continue;
          }
          const sourceGeojson: unknown = JSON.parse(await assets.geojson!.text());
          if (!isLegacyRouteGeoJson(sourceGeojson)) {
            if (!hasRepairableShortGeoJsonLine(sourceGeojson)) {
              invalid.push(slug);
              continue;
            }
            const repaired = repairLegacyGeoJsonFromGpx(sourceGeojson, gpxSegments);
            if (repaired && isLegacyRouteGeoJson(repaired)) {
              assets.originalGeojson = assets.geojson;
              assets.geojson = new File([JSON.stringify(repaired)], assets.geojson!.name, {
                type: "application/geo+json",
              });
            } else {
              geometryWarning = true;
            }
          }
        } catch {
          invalid.push(slug);
          continue;
        }
        found.push({
          slug,
          assets,
          totalBytes: Object.values(assets).reduce((total, file) => total + (file?.size ?? 0), 0),
          geometryWarning,
        });
      }
      if (!found.length || invalid.length) {
        throw new Error(invalid.length
          ? `${invalid.length} trail folders are missing required files or have invalid source data.`
          : "No trail folders were found. Select the library's `trails` directory.");
      }

      const pilot = pilotBatch(found);
      const statusResponse = await fetch("/api/admin/import/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify({ slugs: pilot.map((entry) => entry.slug) }),
      });
      const status = await readJsonResponse<{ trails: ImportStatus[] }>(statusResponse);
      const completedPilot = status.trails.length === pilot.length &&
        status.trails.every((entry) => entry.status === "imported");
      setEntries(found);
      setLibraryAssets(libraryFiles);
      setPilotImported(completedPilot);
      setPilotValidated(false);
      await Promise.all([refreshImportStatus(), refreshLibraryStatus()]);
      const totalBytes = found.reduce((total, entry) => total + entry.totalBytes, 0) +
        Object.values(libraryFiles).reduce((total, file) => total + (file?.size ?? 0), 0);
      const repairedCount = found.filter((entry) => entry.assets.originalGeojson).length;
      const warningCount = found.filter((entry) => entry.geometryWarning).length;
      setMessage(`${found.length} trails checked · ${(totalBytes / 1_000_000).toFixed(1)} MB · ` +
        `${pilot.length}-trail size-stratified pilot${completedPilot ? " already imported" : " ready"}.` +
        (repairedCount ? ` ${repairedCount} short map geometries will be regenerated from GPX; originals stay private.` : "") +
        (warningCount ? ` ${warningCount} routes cannot be mapped; originals will stay private and approval will be blocked.` : ""));
    } catch (caught) {
      setEntries([]);
      setError(caught instanceof Error ? caught.message : "The selected library could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  async function importBatch(batch: ImportEntry[], label: string): Promise<void> {
    setBusy(true);
    setError("");
    setMessage(`Starting ${label}. The batch can be resumed by selecting the same folder again.`);
    setProgress({ completed: 0, total: batch.length });
    let importedNow = 0;
    let alreadyImported = 0;
    try {
      const libraryForm = new FormData();
      for (const field of requiredLibraryFields) {
        const file = libraryAssets[field];
        if (!file) throw new Error("Run the dry check again to include all private library report files.");
        libraryForm.set(field, file, file.name);
      }
      const libraryResponse = await fetch("/api/admin/import/library", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        body: libraryForm,
      });
      const libraryResult = await readJsonResponse<{ imported: boolean; files: LibrarySourceFile[] }>(libraryResponse);
      setLibraryImported(true);
      setLibraryResumable(false);
      setLibrarySources(libraryResult.files);
      for (let index = 0; index < batch.length; index += 1) {
        const entry = batch[index];
        const form = new FormData();
        for (const [field, file] of Object.entries(entry.assets)) {
          if (file) form.set(field, file, file.name);
        }
        const response = await fetch("/api/admin/import/trail", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          body: form,
        });
        const result = await readJsonResponse<{ imported: boolean; ok: boolean }>(response);
        if (result.imported) importedNow += 1;
        else alreadyImported += 1;
        setProgress({ completed: index + 1, total: batch.length });
      }
      if (label === "pilot") {
        setPilotImported(true);
        setPilotValidated(false);
      }
      await refreshImportStatus();
      onComplete();
      setMessage(`${label === "pilot" ? "Pilot" : "Library"} done · ${importedNow} imported · ${alreadyImported} already present.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The import stopped unexpectedly.");
      setMessage("No existing trail edits were overwritten. Re-select the same folder to resume safely.");
    } finally {
      setBusy(false);
    }
  }

  const pilot = pilotBatch(entries);
  return <section className={styles.panel} aria-labelledby="legacy-import-title">
    <div className={styles.panelHeader}>
      <div>
        <p className={styles.eyebrow}>OWNER ONLY · PRIVATE R2</p>
        <h2 className={styles.sectionTitle} id="legacy-import-title">Import local library</h2>
        <p className={styles.sectionCopy}>Select the existing `data/trails` directory. Source files stay private; publishing is not part of import.</p>
      </div>
    </div>
    <label className={styles.fieldLabel}>Local trails directory
      <input ref={inputRef} className={styles.control} type="file" multiple
      accept=".json,.gpx,.geojson,.md,.csv"
        onChange={(event) => {
          setFiles(Array.from(event.currentTarget.files ?? []));
          setEntries([]);
          setLibraryAssets({});
          setLibraryImported(false);
          setLibraryResumable(false);
          setLibrarySources([]);
          setPilotImported(false);
          setPilotValidated(false);
          setMessage("");
          setError("");
        }} />
    </label>
    <div className={styles.actions}>
      <button type="button" className={`${styles.button} ${styles.secondary}`}
        disabled={busy || files.length === 0} onClick={() => void inspectFolder()}>
        Dry run · check files
      </button>
      <button type="button" className={styles.button}
        disabled={busy || !entries.length || pilotImported}
        onClick={() => void importBatch(pilot, "pilot")}>
        Import {pilot.length || 10}-trail pilot
      </button>
      {pilotImported && <label className={styles.right}>
        <input className={styles.check} type="checkbox" checked={pilotValidated}
          disabled={busy} onChange={(event) => setPilotValidated(event.target.checked)} />
        I checked pilot routes, available maps/elevation, and geometry warnings.
      </label>}
      <button type="button" className={styles.button}
        disabled={busy || !entries.length || !pilotImported || !pilotValidated}
        onClick={() => void importBatch(entries, "all remaining trails")}>
        Import all {entries.length || 642} trails
      </button>
    </div>
    <p className={styles.subtle}>{serverImported} imported · {serverResumable} resumable</p>
    <p className={styles.subtle}>
      {libraryImported ? "Private library reports/indexes saved"
        : libraryResumable ? "Private library report upload can be resumed"
          : "Private library reports/indexes not yet saved"}
    </p>
    {libraryImported && <div className={styles.actions}>
      {librarySources.map((source) => <a
        className={`${styles.button} ${styles.secondary}`}
        href={`/api/admin/library-source/${encodeURIComponent(source.filename)}`}
        download={source.filename}
        key={source.filename}
      >{source.filename} · {(source.size / 1024).toFixed(1)} KB</a>)}
    </div>}
    {progress && <p className={styles.subtle}>Current batch: {progress.completed} / {progress.total}</p>}
    {message && <p className={styles.notice} role="status">{message}</p>}
    {error && <p className={`${styles.notice} ${styles.noticeError}`} role="alert">{error}</p>}
  </section>;
}
