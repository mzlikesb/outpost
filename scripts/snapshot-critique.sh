#!/usr/bin/env bash
# Art critique for small PRs that touch src/scene, src/ui or src/index.css: no persona, just
# phone and pc screenshots of the PR's Preview, then scripts/neon-art-critique.sh posts the critique.
# Usage: scripts/snapshot-critique.sh <pr-number> [preview-url] [sha]
# The wait is scripts/preview-wait.sh (shared with playtest.sh).
# The Preview URL and the deployed commit come from the deploy bot's `<!-- preview-url -->` PR comment.
# sha defaults to the PR head. It shoots only when the deployed commit (first 7 chars) equals sha;
# otherwise it polls every SNAPSHOT_WAIT_INTERVAL seconds (default 20) up to SNAPSHOT_WAIT_MAX (default 600)
# and then fails without shooting or posting. A given preview-url must equal the comment's URL.
# Production URLs are rejected (by the comment match and again by snapshot.mjs).
set -euo pipefail
usage='usage: scripts/snapshot-critique.sh <pr-number> [preview-url] [sha]'
pr=${1:?$usage}
url_arg=${2:-}
sha=${3:-}
cd "$(git rev-parse --show-toplevel)"
[ -n "$sha" ] || sha=$(gh pr view "$pr" --json headRefOid -q .headRefOid)
# Same wait as playtest.sh (scripts/preview-wait.sh); SNAPSHOT_WAIT_* still set it here.
deploy=$(PREVIEW_WAIT_INTERVAL=${SNAPSHOT_WAIT_INTERVAL:-20} PREVIEW_WAIT_MAX=${SNAPSHOT_WAIT_MAX:-600} \
  scripts/preview-wait.sh "$pr" "$sha" "$url_arg") || {
  echo "Nothing shot or posted." >&2
  exit 1
}
url=${deploy%% *}

out=$(node scripts/snapshot.mjs "$url" "$sha")
resdir=$(tail -n 1 <<<"$out")
echo "snapshot: $resdir"
exec scripts/neon-art-critique.sh "$pr" "$resdir" "$sha"
