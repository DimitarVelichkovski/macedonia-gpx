import { XMLParser, XMLValidator } from "fast-xml-parser";

type JsonRecord = Record<string, unknown>;

const parser = new XMLParser({
  ignoreAttributes: false,
  parseAttributeValue: false,
  parseTagValue: false,
  removeNSPrefix: true,
  trimValues: true,
});

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asArray(value: unknown): unknown[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function validatePoints(value: unknown): number | null {
  const points = asArray(value);
  let validCount = 0;
  for (const point of points) {
    if (!isRecord(point)) return null;
    const latitudeText = point["@_lat"];
    const longitudeText = point["@_lon"];
    if (typeof latitudeText !== "string" || !latitudeText.trim() ||
        typeof longitudeText !== "string" || !longitudeText.trim()) return null;
    const latitude = Number(latitudeText);
    const longitude = Number(longitudeText);
    if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
        !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
      return null;
    }
    validCount += 1;
  }
  return validCount;
}

export function isValidLegacyGpx(source: string): boolean {
  if (!source.trim() || /<!DOCTYPE|<!ENTITY/i.test(source) || XMLValidator.validate(source) !== true) {
    return false;
  }

  const document: unknown = parser.parse(source);
  if (!isRecord(document) || !isRecord(document.gpx)) return false;
  const root = document.gpx;
  let hasUsableSegment = false;
  let segmentCount = 0;
  let pointCount = 0;

  for (const track of asArray(root.trk)) {
    if (!isRecord(track)) return false;
    for (const segment of asArray(track.trkseg)) {
      if (!isRecord(segment)) return false;
      const count = validatePoints(segment.trkpt);
      if (count === null) return false;
      segmentCount += 1;
      pointCount += count;
      if (count >= 2) hasUsableSegment = true;
    }
  }

  for (const route of asArray(root.rte)) {
    if (!isRecord(route)) return false;
    const count = validatePoints(route.rtept);
    if (count === null) return false;
    segmentCount += 1;
    pointCount += count;
    if (count >= 2) hasUsableSegment = true;
  }

  return hasUsableSegment && segmentCount <= 1_000 && pointCount <= 100_000;
}
