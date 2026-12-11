#!/usr/bin/env bash
# Verify a fora-cli release end to end: GitHub Release assets, downstream
# workflow conclusions, and npm registry publication.
#
# Usage: verify-release.sh <version> [--wait-seconds <n>] [--package <name>]
#   <version>        e.g. 0.3.3 (no leading v)
#   --wait-seconds   poll every 15s until all checks pass or the budget ends
#                    (npm CDN propagation can lag several minutes)
#
# Exit 0 only if every check passes. Requires: gh, curl, python3, git.
# Run from the repository root (asset expectations are read from
# .github/workflows/release-binaries.yml).
set -u

version=""
wait_seconds=0
package="fora-cli"
tag_prefix="fora-cli-v"

while [ $# -gt 0 ]; do
  case "$1" in
    --wait-seconds) wait_seconds="${2:?missing value for --wait-seconds}"; shift 2 ;;
    --package) package="${2:?missing value for --package}"; shift 2 ;;
    -h|--help) echo "usage: verify-release.sh <version> [--wait-seconds <n>] [--package <name>]"; exit 2 ;;
    *) [ -z "$version" ] && version="$1" || { echo "unexpected argument: $1" >&2; exit 2; }; shift ;;
  esac
done
if [ -z "$version" ]; then
  echo "usage: verify-release.sh <version> [--wait-seconds <n>] [--package <name>]" >&2
  exit 2
fi
tag="${tag_prefix}${version}"

check_all() {
  local failures=0

  echo "== GitHub Release $tag =="
  local assets
  assets=$(gh release view "$tag" --json tagName,assets --jq '[.assets[].name] | sort | join("\n")' 2>/dev/null)
  if [ -z "$assets" ]; then
    echo "FAIL: no release found for $tag (tag or release missing)"
    failures=$((failures + 1))
  else
    local expected=""
    if [ -f .github/workflows/release-binaries.yml ]; then
      expected=$(grep -E '^[[:space:]]*- asset:' .github/workflows/release-binaries.yml \
        | awk '{print $NF}' | sort | while read -r a; do printf '%s\n%s.sha256\n' "$a" "$a"; done | sort)
    fi
    if [ -n "$expected" ] && [ "$expected" != "$assets" ]; then
      echo "FAIL: release assets differ from the build matrix (missing: $(comm -23 <(printf '%s\n' "$expected") <(printf '%s\n' "$assets") | tr '\n' ' '))"
      failures=$((failures + 1))
    else
      echo "PASS: release assets match the build matrix ($(printf '%s\n' "$assets" | wc -l | tr -d ' ') assets)"
    fi
  fi

  echo "== Downstream workflows =="
  local wf conclusion
  for wf in "Publish to npm" "Release binaries"; do
    conclusion=$(gh run list --workflow "$wf" --limit 1 --json conclusion,status \
      --jq '.[0] | if .status != "completed" then "pending" else (.conclusion // "unknown") end' 2>/dev/null)
    if [ "$conclusion" = "success" ]; then
      echo "PASS: $wf latest run succeeded"
    else
      echo "FAIL: $wf latest run is '$conclusion' (expected success) — see fora-release triage before rerunning"
      failures=$((failures + 1))
    fi
  done

  echo "== npm registry =="
  local packument latest has_version doc_code
  packument=$(curl -s -H "Cache-Control: no-cache" "https://registry.npmjs.org/$package")
  latest=$(printf '%s' "$packument" | python3 -c 'import json,sys; print(json.load(sys.stdin).get("dist-tags", {}).get("latest", ""))' 2>/dev/null)
  has_version=$(printf '%s' "$packument" | python3 -c 'import json,sys; print("yes" if "'"$version"'" in json.load(sys.stdin).get("versions", {}) else "no")' 2>/dev/null)
  doc_code=$(curl -s -o /dev/null -w '%{http_code}' -H "Cache-Control: no-cache" "https://registry.npmjs.org/$package/$version")
  if [ "$latest" = "$version" ] && [ "$has_version" = "yes" ] && [ "$doc_code" = "200" ]; then
    echo "PASS: npm $package latest is $version (version document HTTP $doc_code)"
  else
    echo "FAIL: npm latest='$latest' has_version=$has_version version_doc_http=$doc_code (expected latest=$version, yes, 200; CDN propagation lag is possible)"
    failures=$((failures + 1))
  fi

  return $failures
}

deadline=$((SECONDS + wait_seconds))
attempt=1
while true; do
  echo "--- attempt $attempt ---"
  if check_all; then
    echo "OK: $tag is fully published (GitHub Release assets + workflows + npm latest)"
    exit 0
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "FAIL: $tag did not verify within ${wait_seconds}s" >&2
    exit 1
  fi
  echo "waiting 15s before re-checking (budget ${wait_seconds}s)..."
  sleep 15
  attempt=$((attempt + 1))
done
