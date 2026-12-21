#!/usr/bin/env bash
# Gate for the Overture refresh: fails unless the working tree differs from HEAD only where scripts/update.mjs is
# allowed to write. Runs in both workflow jobs: after the refresh, and again on the patch before it is pushed.
#   - no file may be created or deleted
#   - only the files below may change
#   - app.js only on VETTED_RELEASE and the four generated fallback-list lines
#   - index.html only on vendored-asset integrity attributes; README.md only on the lines update.mjs maintains
set -euo pipefail

fail() { echo "::error title=Refresh changed more than it may::$1"; exit 1; }

untracked=$(git ls-files --others --exclude-standard)
[ -z "$untracked" ] || fail "new files appeared: $(echo "$untracked" | tr '\n' ' ')"
deleted=$(git diff --name-only --diff-filter=D HEAD)
[ -z "$deleted" ] || fail "files were deleted: $(echo "$deleted" | tr '\n' ' ')"

allowed='^(vendor/(maplibre-gl\.mjs|maplibre-gl-worker\.mjs|maplibre-gl\.css|pmtiles\.js|earcut\.min\.js|versions\.json)|index\.html|app\.js|taxonomy\.csv|overture-schema\.json|README\.md)$'
bad=$(git diff --name-only HEAD | grep -vE "$allowed" || true)
[ -z "$bad" ] || fail "unexpected files changed: $(echo "$bad" | tr '\n' ' ')"

# Prints the changed lines of a file that do not match the given pattern.
stray_lines() {
  git diff -U0 HEAD -- "$1" | grep -E '^[+-]' | grep -vE '^(\+\+\+|---) ' | cut -c2- | grep -vE "$2" || true
}
release_line="^const VETTED_RELEASE = '[0-9]{4}-[0-9]{2}-[0-9]{2}\.[0-9]+';$"
fallback_line="^const (waterClasses|facilityClassList|buildingClasses|landUseClasses) = \`[a-z0-9_. -]*\`\.split\(' '\);$"
extra=$(stray_lines app.js "$release_line|$fallback_line")
[ -z "$extra" ] || fail "app.js changed beyond VETTED_RELEASE and the fallback lists: $(echo "$extra" | cut -c1-200 | head -5)"
extra=$(stray_lines index.html 'integrity="sha384-')
[ -z "$extra" ] || fail "index.html changed beyond integrity hashes: $(echo "$extra" | cut -c1-200 | head -5)"
extra=$(stray_lines README.md 'opens on `|-category Places taxonomy \(|; SHA-256: `|are vendored in `vendor/`')
[ -z "$extra" ] || fail "README.md changed beyond the lines update.mjs maintains: $(echo "$extra" | cut -c1-200 | head -5)"
echo "Scope check passed: $(git diff --name-only HEAD | tr '\n' ' ')"
