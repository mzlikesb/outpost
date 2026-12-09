#!/usr/bin/env bash
# Persona playtest runner entry point. The run itself lives in playtest.mjs.
# Usage: scripts/playtest.sh [--serial] [--sha <SHA>] <URL> [persona...]
# For a Preview URL (https://pr-<N>-outpost.<account>.workers.dev) it first waits until the deploy
# bot's `<!-- preview-url -->` comment on PR N names the commit under test (--sha, else the PR
# head, then passed on as --sha so run.json records it), via scripts/preview-wait.sh (#128).
# If the Preview never serves that commit it exits 1 with nothing launched. localhost URLs and
# bad usage go straight to playtest.mjs (which reports usage with exit 2).
set -euo pipefail
here=$(dirname "$0")
runner() { exec node "$here/playtest.mjs" "$@"; }

sha="" url="" given_sha=0
args=("$@")
i=0
while [ "$i" -lt "${#args[@]}" ]; do
  a=${args[$i]}
  case "$a" in
    --serial) ;;
    --sha) given_sha=1; i=$((i + 1)); sha=${args[$i]:-} ;;
    --sha=*) given_sha=1; sha=${a#--sha=} ;;
    --*) runner "$@" ;;
    *) [ -n "$url" ] || url=$a ;;
  esac
  i=$((i + 1))
done
[ "$given_sha" = 0 ] || [ -n "$sha" ] || runner "$@"

pr=$(sed -nE 's#^https://pr-([0-9]+)-outpost\.[a-z0-9-]+\.workers\.dev/?$#\1#p' <<<"$url")
[ -n "$pr" ] || runner "$@"

deploy=$("$here/preview-wait.sh" "$pr" "$sha" "$url") || {
  echo "Preview does not serve the commit under test. No persona launched." >&2
  exit 1
}
if [ "$given_sha" = 0 ]; then
  runner --sha "${deploy#* }" "$@"
fi
runner "$@"
