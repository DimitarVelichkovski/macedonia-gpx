#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
root="$HOME/.local/share/macedonia-gpx-queue"
units="$HOME/.config/systemd/user"
for tool in python3 gh codex git node systemctl; do command -v "$tool" >/dev/null; done
mkdir -p "$root" "$units"
exec 9>"$root/lock"
flock -n 9 || { echo 'Job active. Wait for completion before upgrading.' >&2; exit 1; }
export PATH="$(dirname "$(command -v codex)")":"$(dirname "$(command -v gh)")":"$(dirname "$(command -v node)")":/usr/local/bin:/usr/bin:/bin
unset OPENAI_API_KEY CODEX_API_KEY GH_TOKEN GITHUB_TOKEN
codex login status 2>&1 | grep -qi 'logged in using chatgpt' || {
    echo 'Run codex login with your ChatGPT account first.' >&2
    exit 1
}
codex exec --help | grep -q -- '--ignore-user-config' || {
    echo 'Codex must support --ignore-user-config.' >&2
    exit 1
}
python3 codex_queue.py --check-access
if [[ -f "$root/worker.py" ]]; then
    cp -p "$root/worker.py" "$root/worker.py.previous"
fi
install -m 700 codex_queue.py "$root/worker.next"
mv "$root/worker.next" "$root/worker.py"
cat > "$units/mk-gpx-queue.service" <<EOF
[Unit]
Description=Macedonia GPX single Codex job

[Service]
Type=oneshot
UMask=0077
Environment="PATH=$PATH"
WorkingDirectory=%h/.local/share/macedonia-gpx-queue
ExecStart=/usr/bin/python3 %h/.local/share/macedonia-gpx-queue/worker.py --run
TimeoutStartSec=5h
KillMode=control-group
EOF
cat > "$units/mk-gpx-queue.timer" <<'EOF'
[Unit]
Description=Poll approved Macedonia GPX issues

[Timer]
OnActiveSec=10s
OnUnitInactiveSec=2min
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF
systemctl --user daemon-reload
flock -u 9
systemctl --user enable --now mk-gpx-queue.timer
systemctl --user is-active mk-gpx-queue.timer
