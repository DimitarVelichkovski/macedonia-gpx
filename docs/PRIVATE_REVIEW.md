# Private review desk · #66

## Owner setup

Use a trusted single-user machine with Python 3.10+, the project's locked
Leaflet installation (from `npm ci` in the application checkout), and an
existing private library. No geographic index or accepted pilot is needed.
Keep all library, cache, backup and login material private. Never attach it
to a repository, preview, issue or log.

1. Inspect the application and library heads and dirty files with
   `git status --short --branch` and `git log -1 --oneline` in each checkout.
   Leave existing edits in place. Stop other writers and use one desk process.
2. Before editing, make an owner-only offline copy of the entire private
   data folder and any existing pilot store. Check the copy by restoring
   into a separate empty directory and comparing the trees. Use the restored
   copy for a rehearsal. Do not point two editors at one library.
3. Set `LIBRARY` privately to the parent of the existing `data/trails`
   directory. For a local-only session run
   `python3 scripts/review_gui.py --data "$LIBRARY/data" --no-browser`.
   The server only binds IPv4 loopback. Stop with Ctrl+C before switching modes.

## Private HTTPS

Only the owner should configure access. Use an existing private tailnet with
HTTPS and a dedicated node. Check the node's Serve and Funnel status first.
Leave existing handlers intact. Do not enable Funnel, port forwarding,
public proxies or paid services. Restrict TCP 443 on this node in tailnet
policy to the individual owner's login. Check for broader additive grants,
shared devices and default allow-all rules. Test the policy denies another
identity before proceeding. If isolation is uncertain, stay local.

In a private, unlogged terminal set `SERVE_HOST` to the node's full lowercase
DNS name without scheme, port or trailing dot and `OWNER_LOGIN` to the
owner's exact Tailscale login. Use an innocuous machine name as HTTPS
certificates can expose DNS names. Start the application first.

```sh
python3 scripts/review_gui.py --data "$LIBRARY/data" --no-browser \
  --serve-host "$SERVE_HOST" --owner "$OWNER_LOGIN"
```

In a second private terminal, check the installed CLI's help and start a
foreground, tailnet-only HTTPS proxy on an unused listener.

```sh
tailscale serve --https=443 http://127.0.0.1:8765
```

Use the private address shown by Serve from an owner device connected to
the tailnet. Use the temporary application login displayed in the first
terminal. Keep both terminals private. Never put credentials in a URL.
Serve must preserve Host and supply its authenticated Tailscale-User-Login
header. The desk rejects other identities, duplicate headers, mismatched
origins and writes without an exact HTTPS Origin. It requires the app
password for data and mutations. Local processes can forge proxy headers,
so the host itself must be trusted. Remote imports are disabled. A 403
calls for checking identity, DNS name, origin and proxy configuration.
Keep the checks enabled.

**Stop** the foreground proxy with Ctrl+C first and verify it is gone with
`tailscale serve status`. Stop the desk with Ctrl+C. **Restart** by repeating
the two start commands. The password rotates. Reload and sign in again.
If the desk crashes, stop Serve before reusing the port. Close private tabs
and clear site data on a device you are retiring.

## Review and recovery

The queue counts readable drafts, approved records and archives. Search
and filter the full library or select the pilot explicitly. The browser
remembers the last selected slug per origin. Skip advances without saving.
Save before switching devices. A conflict means another write changed the
revision. Preserve unsaved text privately, reload and reconcile manually.

The offline route line and elevation profile use local GeoJSON. GPX analysis
compares opposite samples at equal distances to flag retracing. Closed tracks
with at least 15 of 19 matching sample pairs are suggested as out-and-backs.
Check the line manually. Walking time adds descent at 1,200 m per hour and
an extra hour per 1,200 vertical metres above 15% mean absolute grade.
These are heuristics. Incomplete elevation needs independent review.
Save and verify both walking effort and snow-free SAC with evidence. Keep
winter observations separate. Check [rights](TRAIL_SOURCES.md), then
explicitly approve. Approval changes local status only. Archive keeps the
files and restore returns to review. Existing approvals remain untouched
on startup. Older approvals lacking evidence must return to review before
a fresh export. The desk cannot run a batch. Changes to pilot inputs or
results require a fresh [pilot review](TRAIL_PILOT.md).

Before each existing-record mutation the desk copies the mutable files to
`data/review-backups/<timestamp>-<slug>-<suffix>/`. Retain these privately
and monitor free space. A storage failure requires inspection before retrying.
For recovery stop both processes, preserve the current tree separately and
choose the correct completed backup by slug and time. Ignore folders missing
the `complete` marker. Restore metadata.json, field-review.json and
original-draft.json together into a disposable copy of that trail. Move
sidecars absent from that backup aside. For regeneration, restore any
matching files in the backup's pilot subfolder to a copy of the private
pilot store. Keep GPX and geometry unchanged. Compare the restored values,
approval and field evidence locally before replacing affected files with the
verified copies. For wider damage use the full offline backup.

## Pending device QA · #47

Separately record the tested revision, iOS/Safari version, viewport, network
and pass/fail results privately. On cellular with Wi-Fi off, verify denial
with the tunnel disconnected, denial for a second identity, then owner
sign-in, queue count, search, skip, profile, save, reload, cross-device
conflict and restart. Check portrait and landscape with keyboard visible
and bottom actions reachable. Use disposable data. Record no route names,
locations, login details or private addresses in public evidence.
