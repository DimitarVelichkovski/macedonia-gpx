#!/usr/bin/env bash
# Linux entry point. Only "snapshot" changes the committed public snapshot.
set -euo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
command -v python3 >/dev/null && python3 -c 'import sys; sys.exit(sys.version_info < (3,10))' || {
    echo "Python 3.10 or newer is required." >&2
    exit 1
}

command_name=${1:-setup}
if (( $# )); then shift; fi
mkdir -p data/incoming data/trails

case "$command_name" in
    review) exec python3 scripts/review_gui.py "$@" ;;
    import|fetch)
        # Rebuild the local index even after a partially successful batch.
        result=0
        if [[ "$command_name" == fetch ]]; then
            python3 scripts/import_links.py "$@" || result=$?
        else
            python3 scripts/import_trails.py --offline "$@" || result=$?
        fi
        python3 scripts/build_catalog.py
        exit "$result"
        ;;
    snapshot) exec python3 scripts/prepare_release.py "$@" ;;
    check) exec python3 scripts/release.py --check ;;
    setup|preview|dev|release) ;;
    *) echo "Usage: bash scripts/linux.sh {setup|check|preview|dev|import|fetch|review|snapshot|release}" >&2; exit 2 ;;
esac

command -v npm >/dev/null && command -v node >/dev/null && node -e '
    const [major, minor] = process.versions.node.split(".").map(Number)
    process.exit(major > 22 || (major === 22 && minor >= 13) ? 0 : 1)
' || {
    echo "Install Node.js 22.13+ with npm, then run this command again." >&2
    exit 1
}
export NEXT_TELEMETRY_DISABLED=1
if [[ "$command_name" == setup || ! -x node_modules/.bin/next ]]; then
    npm ci --no-audit --no-fund
fi
case "$command_name" in
    setup|release) npm run release ;;
    preview)
        unset GITHUB_ACTIONS
        python3 scripts/release.py
        echo "Preview at http://127.0.0.1:3000/ (Ctrl+C to stop)"
        exec python3 -m http.server 3000 --bind 127.0.0.1 --directory out
        ;;
    dev)
        python3 scripts/release.py --catalog-only
        export TRAIL_CATALOG_PATH=release-data/catalog.json
        exec npm run dev -- --hostname 127.0.0.1
        ;;
esac
