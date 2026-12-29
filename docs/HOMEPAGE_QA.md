# Homepage regression checks (#21)

Use the public snapshot in a disposable checkout. Run `npm test` and serve `out/` on loopback. Repeat at desktop width and 390 px.

1. Compare the route count and rounded total kilometres to the public manifest. Check for a clear page without review totals, internal status filters or unfinished analyzer links.
2. Follow Explore to the catalogue. Open a card, verify that its GPX download matches the snapshot, then return via All trails.
3. Open Submit a GPX. Confirm that the form still accepts a GPX attachment. Leave it unsent. Use the brand link to return home. On desktop also follow About.
4. In a disposable component fixture render Home with an empty trail array. Expect zero routes, zero kilometres, no NaN and an invitation to submit at the Explore anchor. The release validator intentionally rejects empty snapshots.

Record the tested SHA, browser, viewport, URL and results in the issue. Do not use private review data.
