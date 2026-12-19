# Security

Report vulnerabilities privately through GitHub's "Report a vulnerability" form on the repository's Security tab. Please do not open a public issue.

## Model

ctOS is a static site with no server, accounts, cookies or API keys. Hardening in place:

- A strict Content-Security-Policy (`index.html` meta tag plus `_headers`): no inline scripts, no third-party script origins, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`, and `connect-src` limited to the Overture, Wikidata, Nominatim and MapLibre-glyph hosts.
- MapLibre, PMTiles and Earcut are vendored in `vendor/` (versions pinned) instead of loaded from a CDN; classic scripts and CSS carry Subresource Integrity hashes.
- `_headers` adds HSTS, `nosniff`, clickjacking protection (`frame-ancestors`, `X-Frame-Options`), COOP/CORP, a restrictive Permissions-Policy and a strict Referrer-Policy. The framing headers cannot be set from a meta tag, so the host must serve `_headers` (or equivalent).
- All data-derived text is escaped before it reaches `innerHTML`; external links are restricted to http(s) and use `rel="noopener noreferrer"`.

When updating a vendored library, replace the file and regenerate its `integrity` hash in `index.html`:
`openssl dgst -sha384 -binary vendor/FILE | openssl base64 -A`
