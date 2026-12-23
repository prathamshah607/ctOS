# Security

Report vulnerabilities privately through GitHub's "Report a vulnerability" form on the repository's Security tab. Please do not open a public issue.

## Model

ctOS is a static site with no server, accounts, cookies or API keys. Hardening in place:

- A strict Content-Security-Policy (`index.html` meta tag plus `_headers`): no inline scripts, no third-party script origins, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, and `connect-src` limited to the Overture, Nominatim and MapLibre-glyph hosts.
- MapLibre, PMTiles and Earcut are vendored in `vendor/` (versions pinned) instead of loaded from a CDN; classic scripts and CSS carry Subresource Integrity hashes.
- `_headers` adds HSTS, `nosniff`, clickjacking protection (`frame-ancestors`, `X-Frame-Options`), COOP/CORP, a restrictive Permissions-Policy and a strict Referrer-Policy. The framing headers cannot be set from a meta tag, so the host must serve `_headers` (or equivalent).
- All data-derived text is escaped before it reaches `innerHTML`; external links are restricted to http(s) and use `rel="noopener noreferrer"`.

## Staying current

Nothing that drifts is edited by hand:

- `scripts/update.mjs` also refreshes Overture's own vocabulary: the Places taxonomy (`taxonomy.csv`, the ~2,300 categories, for the release Overture's docs name) and `overture-schema.json` (road, rail, building, infrastructure, water and facade-material classes and subtypes, read from Overture's published JSON schemas, plus the taxonomy's top-level place groups). The app loads `overture-schema.json` at startup; labels, colours and groupings in `app.js` are presentation only, so new values show up automatically and removed ones disappear. Values are validated against a strict pattern before they reach the page.
- `scripts/update.mjs` fetches the latest Overture release (only if its tiles exist), the newest stable version of each vendored library within its current major version (verified against the npm registry's sha512 digest), and rewrites the Subresource Integrity hashes. `--check` reports without changing anything.
- `.github/workflows/overture-refresh.yml` ("Overture refresh") runs it twice a day, so a new Overture release is picked up within about 12 hours of its tiles going up, and commits straight to `master`, only after four gates pass: (1) only the expected files changed, and `app.js`, `index.html` and `README.md` only on the lines the script maintains (`scripts/check-refresh-scope.sh`); (2) the unit, security and vocabulary tests pass, where `tests/vocabulary.test.cjs` checks that every hand-written Overture table in `app.js` places every value, tile layer and field Overture now publishes; (3) a headless-Chrome smoke test (`scripts/smoke.mjs --tiles`) boots the app with no CSP violations, script errors or map errors, and loads the new release's tiles; (4) a second refresh changes nothing. The script writes nothing unless every step succeeds, and refuses a refresh that would remove more than a quarter of any value list, shrink the taxonomy by over 10%, or move to an older release. It adopts a vendored library version only after it has been on npm for 7 days. The job that runs the downloaded code has a read-only token. A separate job with write access applies the tested patch to the exact commit that was tested and pushes it, and it fails rather than rebasing if `master` moved in the meantime. Overture lists a release before all its tiles are uploaded; until they are, a run keeps the vetted release, refreshes everything else and passes, and only tiles still missing 7 days after the release date fail it. A failed run pushes nothing and opens (or updates, at most once a day) an "Overture refresh failed" issue that quotes the failing gate. The next good run closes it. After each good refresh, `.github/workflows/live-check.yml` waits for Cloudflare Pages to serve the new files and runs the browser smoke test against the live site; a failure there opens a "Live site check failed" issue. Visitors stay on `VETTED_RELEASE` throughout, because the app never follows Overture's newest release on its own; it switches only if Overture has deleted the vetted release's tiles. To undo a bad refresh, `git revert` the bot's commit. If you protect `master` with required reviews, allow `github-actions[bot]` to bypass, or the push is rejected.
- `.github/workflows/ci.yml` tests every push and pull request. `tests/security.test.cjs` fails if an SRI hash is stale, a third-party script appears, or the CSP in `index.html` and `_headers` diverge.
- Dependabot keeps the GitHub Actions themselves up to date.
- At runtime the app checks that its remembered Overture release still exists and switches to the current one if Overture has retired it, so a stale cache or build never produces a blank map.

Major-version library upgrades are deliberately manual: edit `vendor/versions.json`, run the script, and test.
