# Security

Report vulnerabilities privately through GitHub's "Report a vulnerability" form on the repository's Security tab. Please do not open a public issue.

## Model

ctOS is a static site with no server, accounts, cookies or API keys. Hardening in place:

- A strict Content-Security-Policy (`index.html` meta tag plus `_headers`): no inline scripts, no third-party script origins, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, and `connect-src` limited to the Overture, Wikidata, Nominatim and MapLibre-glyph hosts.
- MapLibre, PMTiles and Earcut are vendored in `vendor/` (versions pinned) instead of loaded from a CDN; classic scripts and CSS carry Subresource Integrity hashes.
- `_headers` adds HSTS, `nosniff`, clickjacking protection (`frame-ancestors`, `X-Frame-Options`), COOP/CORP, a restrictive Permissions-Policy and a strict Referrer-Policy. The framing headers cannot be set from a meta tag, so the host must serve `_headers` (or equivalent).
- All data-derived text is escaped before it reaches `innerHTML`; external links are restricted to http(s) and use `rel="noopener noreferrer"`.

## Staying current

Nothing that drifts is edited by hand:

- `scripts/update.mjs` also refreshes Overture's own vocabulary: the Places taxonomy (`taxonomy.csv`, the ~2,300 categories, for the release Overture's docs name) and `overture-schema.json` (road, rail, building, infrastructure, water and facade-material classes and subtypes, read from Overture's published JSON schemas, plus the taxonomy's top-level place groups). The app loads `overture-schema.json` at startup; labels, colours and groupings in `app.js` are presentation only, so new values show up automatically and removed ones disappear. Values are validated against a strict pattern before they reach the page.
- `scripts/update.mjs` fetches the latest Overture release (only if its tiles exist), the newest stable version of each vendored library within its current major version (verified against the npm registry's sha512 digest), and rewrites the Subresource Integrity hashes. `--check` reports without changing anything.
- `.github/workflows/weekly-update.yml` runs it every Monday and commits straight to `master`, only after three gates pass: (1) only the expected files changed, and `app.js` only on the `FALLBACK_RELEASE` line; (2) the unit and security tests pass; (3) a headless-Chrome smoke test (`scripts/smoke.mjs`) boots the app with no CSP violations or script errors. The script itself refuses a refresh that would remove more than a quarter of any value list or shrink the taxonomy by over 10%. A failed run pushes nothing and opens (or updates) a "Weekly refresh failed" issue. To undo a bad refresh, `git revert` the bot's commit. If you protect `master` with required reviews, allow `github-actions[bot]` to bypass, or the push is rejected.
- `.github/workflows/ci.yml` tests every push and pull request. `tests/security.test.cjs` fails if an SRI hash is stale, a third-party script appears, or the CSP in `index.html` and `_headers` diverge.
- Dependabot keeps the GitHub Actions themselves up to date.
- At runtime the app checks that its remembered Overture release still exists and switches to the current one if Overture has retired it, so a stale cache or build never produces a blank map.

Major-version library upgrades are deliberately manual: edit `vendor/versions.json`, run the script, and test.
