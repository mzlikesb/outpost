#!/usr/bin/env bash
# Checks playtest.sh (#128): for a Preview URL it starts the runner only when the deploy bot's
# `<!-- preview-url -->` comment names the wanted commit (--sha, else the PR head), waits
# otherwise and fails without launching. localhost skips the check. Fake gh and node, no network.
set -uo pipefail
root="$(cd "$(dirname "$0")/.." && pwd -P)"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail=0
check() {
  if [ "$2" = "$3" ]; then echo "ok   $1"; else echo "FAIL $1: got [$2] want [$3]"; fail=1; fi
}
repo="$tmp/repo"
mkdir -p "$repo/scripts" "$tmp/bin" "$tmp/log"
cp "$root/scripts/playtest.sh" "$root/scripts/preview-wait.sh" "$repo/scripts/"
# playtest.sh ends in `node scripts/playtest.mjs <args>`; a fake node records the arguments.
cat >"$tmp/bin/node" <<'STUB'
#!/usr/bin/env bash
shift
echo "$@" >"$FAKE_LOG/ran"
STUB
cat >"$tmp/bin/gh" <<'STUB'
#!/usr/bin/env bash
case "$1 $2" in
  "repo view") echo o/r ;;
  "pr view") echo "$3" >"$FAKE_LOG/head-pr"; echo "${FAKE_HEAD:-abc1234def5678}" ;;
  "api repos/o/r/issues/7/comments") cat "$FAKE_LOG/comments.json" ;;
  *) exit 1 ;;
esac
STUB
chmod +x "$tmp/bin/node" "$tmp/bin/gh"
git -C "$repo" init -q
git -C "$repo" -c user.email=a@b -c user.name=t commit -q --allow-empty -m init

url=https://pr-7-outpost.me.workers.dev
comments() { # comments <sha7> [login] [url]
  jq -n --arg s "$1" --arg l "${2:-github-actions[bot]}" --arg u "${3:-$url}" '[
    {user:{login:"someone"}, body:"hi"},
    {user:{login:$l}, body:("<!-- preview-url -->\n**Preview:** " + $u + "\n대상 커밋: `" + $s + "`")}]' >"$tmp/log/comments.json"
}
run() { # run <playtest.sh args...>
  rm -f "$tmp/log/ran" "$tmp/log/head-pr"
  (cd "$repo" && env PATH="$tmp/bin:$PATH" FAKE_LOG="$tmp/log" PREVIEW_WAIT_INTERVAL=1 PREVIEW_WAIT_MAX=2 \
    scripts/playtest.sh "$@" >"$tmp/log/out" 2>&1)
}
ran() { cat "$tmp/log/ran" 2>/dev/null || echo "(not run)"; }

comments abc1234
run --sha abc1234def5678 "$url" ari
check "match: exit 0" "$?" 0
check "match: runner gets the args" "$(ran)" "--sha abc1234def5678 $url ari"

run --serial "--sha=ABC1234FFFF" "$url/"
check "--sha= form, trailing slash, case-insensitive: ok" "$?" 0

run "$url" ari
check "no --sha: PR head checked" "$(cat "$tmp/log/head-pr" 2>/dev/null)" 7
check "no --sha: runner records the PR head" "$(ran)" "--sha abc1234def5678 $url ari"

comments 1111111
run --sha abc1234def5678 "$url"
check "mismatch: times out nonzero" "$?" 1
check "mismatch: nothing launched" "$(ran)" "(not run)"
grep -q '1111111' "$tmp/log/out" && grep -q 'abc1234' "$tmp/log/out"
check "mismatch: says why" "$?" 0

comments abc1234 someone-else
run --sha abc1234 "$url"
check "comment from non-bot ignored" "$?" 1

comments abc1234 github-actions[bot] https://pr-7-outpost.other.workers.dev
run --sha abc1234 "$url"
check "comment URL differs: fails" "$?" 1
check "comment URL differs: nothing launched" "$(ran)" "(not run)"

echo '[]' >"$tmp/log/comments.json"
run --sha abc1234 "$url"
check "no comment: fails" "$?" 1
check "no comment: nothing launched" "$(ran)" "(not run)"

# localhost has no Preview comment to check: the runner starts as before.
run --sha abc1234 http://localhost:5173 ari
check "localhost: exit 0" "$?" 0
check "localhost: runner args unchanged" "$(ran)" "--sha abc1234 http://localhost:5173 ari"

# Bad usage is the runner's to report (exit 2), so it is passed through untouched.
run --nope "$url"
check "unknown option passed to the runner" "$(ran)" "--nope $url"
exit $fail
