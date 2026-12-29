"""Flag candidates within a prepared set. Never coalesce or remove routes."""
from math import ceil

from shapely import STRtree, get_parts, line_interpolate_point, reverse
from shapely.geometry import shape
import numpy as np

from draft_routes import project, read

TOLERANCE = 25  # metres


def share(track, other):
    """Approximate proportion of length within tolerance, excluding gaps."""
    covered = 0
    for part in get_parts(track):
        count = max(1, ceil(part.length / 30))
        points = line_interpolate_point(part, (np.arange(count) + 0.5) / count, normalized=True)
        covered += (
            other.query(points, predicate="dwithin", distance=TOLERANCE)[0].size * part.length / count
        )
    return min(1, covered / track.length) if track.length else 0


def classify(left, right):
    if left.equals_exact(right, 0):
        return "exact"
    backwards = reverse(right)
    if right.geom_type == "MultiLineString":
        backwards = type(right)(list(backwards.geoms)[::-1])
    if left.equals_exact(backwards, 0):
        return "reversed"
    # Query each complete line as a single geometry to count each sample once.
    a = share(left, STRtree([right]))
    b = share(right, STRtree([left]))
    if min(a, b) >= 0.9:
        label = "near duplicate"
    elif max(a, b) >= 0.25 and min(left.length * a, right.length * b) >= 200:
        label = "partial overlap"
    else:
        return None
    low, high = sorted((a, b))
    return f"{label} ({low:.0%} and {high:.0%} within {TOLERANCE} m)"


def compare(folders):
    tracks = [project(shape(read(folder / "route.geojson")["geometry"])) for folder in folders]
    tree = STRtree(tracks)
    matches = {folder.name: [] for folder in folders}
    for i, track in enumerate(tracks):
        for j in sorted(tree.query(track, predicate="dwithin", distance=TOLERANCE)):
            if j <= i:
                continue
            result = classify(track, tracks[j])
            if result:
                a, b = folders[i].name, folders[j].name
                matches[a].append(f"{b} — {result}")
                matches[b].append(f"{a} — {result}")
    return matches
