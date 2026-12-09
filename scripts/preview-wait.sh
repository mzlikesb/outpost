#!/usr/bin/env bash
# Waits until a PR's Preview serves the wanted commit, so a check run against it (snapshot
# critique, persona playtest) is not recorded for a commit the Preview does not have yet.
# Usage: scripts/preview-wait.sh <pr-number> [sha] [preview-url]
# Reads the deploy bot's newest `<!-- preview-url -->` PR comment (github-actions[bot] only) for
# the Preview URL and the deployed commit. sha defaults to the PR head. Succeeds when the deployed
# commit's first 7 chars equal sha's (case-insensitive) and prints "<url> <sha>" on stdout.
# Otherwise polls every PREVIEW_WAIT_INTERVAL seconds (default 20) up to PREVIEW_WAIT_MAX
# (default 600) and exits 1. A given preview-url must equal the comment's URL (exit 1 at once).
set -euo pipefail
usage='usage: scripts/preview-wait.sh <pr-number> [sha] [preview-url]'
pr=${1:?$usage}
sha=${2:-}
url_arg=${3:-}
interval=${PREVIEW_WAIT_INTERVAL:-20}
max_wait=${PREVIEW_WAIT_MAX:-600}
[ -n "$sha" ] || sha=$(gh pr view "$pr" --json headRefOid -q .headRefOid)
want=$(printf '%s' "${sha:0:7}" | tr 'A-F' 'a-f')
repo=$(gh repo view --json nameWithOwner -q .nameWithOwner)

# Prints "<url> <sha7>" of the newest deploy-bot marker comment, or nothing.
read_deploy() {
  gh api "repos/$repo/issues/$pr/comments" --paginate 2>/dev/null | jq -r '
    .[] | select((.user.login // "") == "github-actions[bot]" and (.body | startswith("<!-- preview-url -->")))
    | .body | [ (capture("\\*\\*Preview:\\*\\* (?<u>\\S+)").u // empty), (capture("대상 커밋: `(?<s>[0-9a-fA-F]{7,40})`").s // empty) ]
    | select(length == 2) | "\(.[0]) \(.[1][0:7])"' 2>/dev/null | tail -n 1 || true
}

waited=0
while :; do
  read -r url deployed <<<"$(read_deploy)" || true
  deployed=$(printf '%s' "${deployed:-}" | tr 'A-F' 'a-f')
  if [ -n "${url:-}" ] && [ -n "$url_arg" ] && [ "${url_arg%/}" != "${url%/}" ]; then
    echo "error: given URL ($url_arg) differs from the Preview comment URL ($url)" >&2
    exit 1
  fi
  if [ -n "${url:-}" ] && [ "$deployed" = "$want" ]; then break; fi
  if [ "$waited" -ge "$max_wait" ]; then
    echo "error: Preview deployed ${deployed:-none} but ${want} is needed (waited ${waited}s)." >&2
    exit 1
  fi
  echo "waiting for Preview of ${want} (deployed: ${deployed:-none}, ${waited}s)" >&2
  sleep "$interval"
  waited=$((waited + interval))
done
echo "$url $sha"
