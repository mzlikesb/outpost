#!/usr/bin/env bash
# Checks release-notes.sh against a throwaway repo (main, dev with squash commits) and a fake gh
# that answers `gh pr view <N>` from fixtures. No network.
set -uo pipefail
script="$(cd "$(dirname "$0")" && pwd -P)/release-notes.sh"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
has() { # has <name> <fixed-substring> <text>
  if grep -qF -- "$2" <<<"$3"; then ok "$1"; else bad "$1 (missing: $2)"; fi
}
lacks() { # lacks <name> <fixed-substring> <text>
  if grep -qF -- "$2" <<<"$3"; then bad "$1 (unexpected: $2)"; else ok "$1"; fi
}

repo="$tmp/repo"
git init -q -b main "$repo"
g() { git -C "$repo" -c user.email=t@t -c user.name=t "$@"; }
commit() { # commit <subject> <file>...
  local subject=$1 f
  shift
  for f in "$@"; do mkdir -p "$repo/$(dirname "$f")"; echo "$RANDOM" >>"$repo/$f"; done
  g add -A && g commit -q -m "$subject"
}
mkdir -p "$repo/.github"
# CODEOWNERS covers only .github/; the harness list in the release body comes from
# .github/harness-paths at the release head.
cat >"$repo/.github/CODEOWNERS" <<'EOF'
# comment
/.github/ @mzlikesb
EOF
cat >"$repo/.github/harness-paths" <<'EOF'
# comment
/.github/
/scripts/
/AGENTS.md
/docs/templates/
/wrangler.*
/tsconfig*.json
**/.oxlintrc*
EOF
commit "chore: base" README.md
g update-ref refs/remotes/origin/main HEAD
g switch -q -c dev
commit "feat: lights (#140)" src/App.tsx src/tsconfig.json
commit "chore: hook | pipe (#141)" scripts/hooks/guard-bash.sh
commit "docs: notes without a PR" docs/notes.md
commit "fix: lint config (#142)" src/.oxlintrc.json docs/plans/010-x.md
g update-ref refs/remotes/origin/dev HEAD
dev_sha=$(g rev-parse HEAD)

mkdir -p "$tmp/bin"
cat >"$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
# gh pr view <N> --json title,labels ...: prints {"title","labels"} for known PRs.
[ "$1 $2" = "pr view" ] || exit 1
case "$3" in
  140) echo '{"title":"feat: lights","body":"- 등급: small\n- 관련 이슈: Closes #121, Refs #99\n\nCloses #500 in prose is not the line","labels":[{"name":"size:small"},{"name":"stage:code-review"}]}' ;;
  141) echo '{"title":"chore: hook | pipe","body":"- 관련 이슈: Fixes #130, closes #121","labels":[{"name":"size:large"}]}' ;;
  142) echo '{"title":"fix: lint config","body":"- 관련 이슈: 없음","labels":[{"name":"size:small"}]}' ;;
  *) echo 'no pull requests found' >&2; exit 1 ;;
esac
EOF
chmod +x "$tmp/bin/gh"
run() { (cd "$repo" && PATH="$tmp/bin:$PATH" bash "$script" "$@"); }
# Every option needs a value; a missing one must fail fast, not loop (timeout guards the test).
for opt in --base --head --milestone; do
  (cd "$repo" && PATH="$tmp/bin:$PATH" exec bash "$script" --milestone M "$opt") >"$tmp/opt.out" 2>&1 &
  pid=$!
  for _ in 1 2 3 4 5 6 7 8 9 10; do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
  if kill -0 "$pid" 2>/dev/null; then kill "$pid"; wait "$pid" 2>/dev/null; code=hang; else wait "$pid"; code=$?; fi
  out=$(cat "$tmp/opt.out")
  [ "$code" = 2 ] && ok "$opt without a value exits 2" || bad "$opt without a value: exit $code: $out"
done
out=$(run 2>&1); code=$?
[ "$code" = 2 ] && grep -q "마일스톤" <<<"$out" && ok "missing --milestone exits 2" || bad "missing --milestone: exit $code: $out"

out=$(run --milestone "M5 출시" 2>&1); code=$?
[ "$code" = 0 ] && ok "default range origin/main..origin/dev exits 0" || bad "exit $code: $out"

# Template lines that pr-check reads, with the release grade instead of size.
has "merge commit warning first" "merge commit" "$(grep -m1 -v '^$' <<<"$out")"
has "release grade line" "- 등급: 릴리스" "$out"
# Issues the included PRs close, so the release merge into main (default branch) closes them.
has "closing issues collected, deduped, Refs left out" "- 관련 이슈: Closes #121, Closes #130" "$out"
lacks "Refs is not closed" "Closes #99" "$out"
lacks "only the 관련 이슈 line counts" "#500" "$out"
has "milestone line" "- 마일스톤: M5 출시" "$out"
has "plan link line" "- 플랜 링크: 없음" "$out"
has "review table" "| 코드 리뷰 | Codex |" "$out"
has "head commit named" "${dev_sha:0:7}" "$out"

# PR list: number, title from gh, grade from labels, harness per PR, oldest first.
has "PR 140 small, no harness" "| #140 | feat: lights | small | 없음 |" "$out"
has "PR 141 large, harness, pipe escaped" '| #141 | chore: hook \| pipe | large | 있음 |' "$out"
has "PR 142 nested .oxlintrc is harness" "| #142 | fix: lint config | small | 있음 |" "$out"
if [ "$(grep -n '#140' <<<"$out" | head -1 | cut -d: -f1)" -lt "$(grep -n '#142' <<<"$out" | head -1 | cut -d: -f1)" ]
then ok "oldest PR first"; else bad "PR order"; fi
has "commit without a PR listed" "docs: notes without a PR" "$out"
has "counts" "PR 3개(small 2 · large 1)" "$out"

# Harness section lists protected files only.
has "harness file listed" '`scripts/hooks/guard-bash.sh`' "$out"
has "nested lint config listed" '`src/.oxlintrc.json`' "$out"
lacks "anchored tsconfig pattern does not match src/" '`src/tsconfig.json`' "$out"
lacks "game code is not harness" '`src/App.tsx`' "$out"
lacks "plans are not harness" '`docs/plans/010-x.md`' "$out"
has "pull reminder when harness changed" "git pull --ff-only" "$out"

# Where to look.
has "release PR Preview" "pr-<번호>" "$out"
has "staging URL" "https://dev-outpost.mintzzzzz42.workers.dev" "$out"

# gh unavailable for a PR: still listed with an unknown grade.
cat >"$tmp/bin/gh" <<'EOF'
#!/usr/bin/env bash
exit 1
EOF
out=$(run --milestone M 2>"$tmp/err"); code=$?
[ "$code" = 0 ] && ok "gh failure still exits 0" || bad "gh failure exit $code"
has "unknown grade, subject as title, marked" "| #140 | feat: lights | ? (PR 정보 못 읽음) |" "$out"
has "gh failure warned on stderr" "#140" "$(cat "$tmp/err")"
has "no PR bodies: issue line 없음" "- 관련 이슈: 없음" "$out"

# A given head commit (the snapshot being cut) instead of origin/dev.
mid=$(g rev-parse HEAD~2)
out=$(run --milestone M --head "$mid" 2>&1)
has "explicit head includes earlier PRs" "#141" "$out"
lacks "explicit head excludes later PRs" "#142" "$out"
has "explicit head named" "${mid:0:7}" "$out"

# Only first-parent history counts; a main → dev recovery merge is listed by its PR number.
g switch -q main
commit "chore: release fix on main" README.md
g switch -q dev
g merge -q --no-ff -m "Merge pull request #150 from mzlikesb/main" main
g update-ref refs/remotes/origin/dev HEAD
out=$(run --milestone M 2>&1)
has "recovery merge listed" "#150" "$out"
lacks "main-side commit not listed separately" "release fix on main" "$out"

# Nothing to release.
out=$(run --milestone M --head origin/main 2>&1); code=$?
[ "$code" = 1 ] && grep -q "앞서 있지 않다" <<<"$out" && ok "empty range exits 1" || bad "empty range: exit $code: $out"

# Bad arguments.
out=$(run --milestone M --nope 2>&1); code=$?
[ "$code" = 2 ] && ok "unknown option exits 2" || bad "unknown option exit $code"
out=$(run --milestone M --head no-such-ref 2>&1); code=$?
[ "$code" = 2 ] && ok "unknown ref exits 2" || bad "unknown ref exit $code: $out"

# After an accidental squash release and the main → dev recovery merge (tasks R1c), the next
# release lists only what came after the squash: #21 (recovery) and #12, not #10 #11 again.
r2="$tmp/r2"
git init -q -b trunk "$r2"
g2() { git -C "$r2" -c user.email=t@t -c user.name=t "$@"; }
c2() { echo "$RANDOM" >>"$r2/$2"; g2 add -A && g2 commit -q -m "$1"; }
c2 "init" a.txt
g2 switch -q -c integ
c2 "feat: ten (#10)" b.txt
c2 "feat: eleven (#11)" c.txt
g2 switch -q trunk
g2 merge -q --squash integ >/dev/null 2>&1 && g2 commit -q -m "release (#20)"
g2 switch -q integ
g2 merge -q --no-ff -m "Merge pull request #21 from o/trunk" trunk
c2 "fix: twelve (#12)" d.txt
out=$(cd "$r2" && PATH="$tmp/bin:$PATH" bash "$script" --base trunk --head integ --milestone M 2>/dev/null)
prs=$(grep -oE '^\| #[0-9]+' <<<"$out" | tr -d '| ' | paste -sd' ' -)
[ "$prs" = "#21 #12" ] && ok "after squash recovery only #21 #12" || bad "after squash recovery: $prs"

# Issue #133: a PR merged into dev after the squash release but before the recovery merge is
# not shipped yet. Order: #10 (shipped by the squash) → squash release → #11 → recovery #21.
r4="$tmp/r4"
git init -q -b trunk "$r4"
g4() { git -C "$r4" -c user.email=t@t -c user.name=t "$@"; }
c4() { echo "$RANDOM" >>"$r4/$2"; g4 add -A && g4 commit -q -m "$1"; }
c4 "init" a.txt
g4 switch -q -c integ
c4 "feat: ten (#10)" b.txt
g4 switch -q trunk
g4 merge -q --squash integ >/dev/null 2>&1 && g4 commit -q -m "release (#20)"
g4 switch -q integ
c4 "feat: eleven (#11)" c.txt
g4 merge -q --no-ff -m "Merge pull request #21 from o/trunk" trunk
out=$(cd "$r4" && PATH="$tmp/bin:$PATH" bash "$script" --base trunk --head integ --milestone M 2>/dev/null)
prs=$(grep -oE '^\| #[0-9]+' <<<"$out" | tr -d '| ' | paste -sd' ' -)
[ "$prs" = "#11 #21" ] && ok "PR merged before the recovery is listed: #11 #21" || bad "before recovery: $prs"
# The same history before the recovery merge: #10 is in the squash, only #11 is new.
out=$(cd "$r4" && PATH="$tmp/bin:$PATH" bash "$script" --base trunk --head integ~1 --milestone M 2>/dev/null)
prs=$(grep -oE '^\| #[0-9]+' <<<"$out" | tr -d '| ' | paste -sd' ' -)
[ "$prs" = "#11" ] && ok "before the recovery merge only #11" || bad "before recovery merge: $prs"

# A proper release (merge commit) and then a PR plus its revert: dev's tree equals the released
# tree again, but neither PR was shipped. Only squash commits (one parent) count as releases.
r5="$tmp/r5"
git init -q -b trunk "$r5"
g5() { git -C "$r5" -c user.email=t@t -c user.name=t "$@"; }
c5() { echo "$RANDOM" >>"$r5/$2"; g5 add -A && g5 commit -q -m "$1"; }
c5 "init" a.txt
g5 switch -q -c integ
c5 "feat: thirty (#30)" b.txt
g5 switch -q trunk
g5 merge -q --no-ff -m "release (#40)" integ
g5 switch -q integ
c5 "feat: thirty-one (#31)" c.txt
g5 revert --no-edit HEAD >/dev/null && g5 commit -q --amend -m 'Revert "feat: thirty-one" (#32)'
out=$(cd "$r5" && PATH="$tmp/bin:$PATH" bash "$script" --base trunk --head integ --milestone M 2>/dev/null)
prs=$(grep -oE '^\| #[0-9]+' <<<"$out" | tr -d '| ' | paste -sd' ' -)
[ "$prs" = "#31 #32" ] && ok "revert back to the released tree still lists #31 #32" || bad "revert after merge release: $prs"

# A release head without .github/harness-paths (an older range) falls back to CODEOWNERS.
# Glob "*" does not cross "/" (only "**" does).
r3="$tmp/r3"
git init -q -b main "$r3"
g3() { git -C "$r3" -c user.email=t@t -c user.name=t "$@"; }
mkdir -p "$r3/.github" "$r3/docs/sub"
printf '/docs/*.md @o\n/lib/**/x.sh @o\n' >"$r3/.github/CODEOWNERS"
g3 add -A && g3 commit -q -m base
g3 update-ref refs/remotes/origin/main HEAD
echo 1 >"$r3/docs/sub/deep.md"; g3 add -A && g3 commit -q -m "docs: deep (#1)"
echo 1 >"$r3/docs/top.md"; g3 add -A && g3 commit -q -m "docs: top (#2)"
mkdir -p "$r3/lib/a/b"; echo 1 >"$r3/lib/a/b/x.sh"; g3 add -A && g3 commit -q -m "lib (#3)"
out=$(cd "$r3" && PATH="$tmp/bin:$PATH" bash "$script" --head HEAD --milestone M 2>/dev/null)
has "/docs/*.md matches docs/top.md" '`docs/top.md`' "$out"
lacks "/docs/*.md does not match docs/sub/deep.md" '`docs/sub/deep.md`' "$out"
has "/lib/**/x.sh crosses folders" '`lib/a/b/x.sh`' "$out"

exit "$fail"
