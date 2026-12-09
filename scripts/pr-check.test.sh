#!/usr/bin/env bash
# Checks pr-check.sh on fake PR and review JSON. Plan 010 C, tasks R1·R1c; stage evidence #162.
# No network: a fake `gh` on PATH serves PR files, comments and compares from $tmp/gh.
set -uo pipefail
cd "$(dirname "$0")"
fail=0
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin" "$tmp/gh"
cat >"$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
# gh api [--paginate] <path>: answers from $FAKE_GH; a missing fixture is a 404.
echo "$*" >>"$FAKE_GH/calls"
[ -z "${FAKE_GH_FAIL:-}" ] || { echo "HTTP 502" >&2; exit 1; }
for a; do p=$a; done
case "$p" in
  */pulls/*/files*) f=files ;;
  */issues/*/comments*) f=comments ;;
  */compare/*) ev=${p##*/compare/}; f=compare-${ev%%...*} ;;
  *) exit 1 ;;
esac
cat "$FAKE_GH/$f.json" 2>/dev/null || { echo "HTTP 404" >&2; exit 1; }
GH
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" FAKE_GH="$tmp/gh"
gh_files() { jq -n --arg f "$1" '$f | split(",") | map(select(. != "")) | map({filename:.})' >"$tmp/gh/files.json"; }
gh_comments() { echo "[${1:-}]" >"$tmp/gh/comments.json"; }
gh_reset() { rm -f "$tmp/gh/calls"; gh_files ""; gh_comments ""; }
gh_reset
HEAD=c9eb9795374a1b2c3d4e5f60718293a4b5c6d7e8
OLD=1111111222222233333334444444555555566666
BODY=$'## 요약\n\n- 등급: small\n- 관련 이슈: Refs #121\n'
NONE_BODY=$'- 관련 이슈: 없음\n'

pr() { # pr <base> <head-ref> <labels-csv> <milestone:yes|no> <auto:yes|no> [body]
  jq -n --arg base "$1" --arg ref "$2" --arg labels "$3" --arg m "$4" --arg a "$5" \
    --arg body "${6:-$BODY}" --arg sha "$HEAD" --arg hr "${HEAD_REPO:-mzlikesb/outpost}" '{
    number:186, state:"open", draft:false,
    base:{ref:$base, repo:{full_name:"mzlikesb/outpost"}}, head:{ref:$ref, sha:$sha, repo:{full_name:$hr}}, body:$body,
    labels:($labels | split(",") | map(select(. != "")) | map({name:.})),
    milestone:(if $m == "yes" then {title:"M5 출시"} else null end),
    auto_merge:(if $a == "yes" then {merge_method:"squash"} else null end)}'
}
rev() { jq -n --arg l "$1" --arg s "$2" --arg c "$3" --arg t "$4" '{user:{login:$l},state:$s,commit_id:$c,submitted_at:$t}'; }
APPROVE=$(rev mzlikesb APPROVED "$HEAD" 2026-11-28T10:00:00Z)

check() { # check <name> <want-exit> <flow> <pr> <reviews> [compare-status] [want-substring]
  echo "$4" >"$tmp/pr.json"; echo "$5" >"$tmp/rv.json"
  local out code
  out=$(bash pr-check.sh "$tmp/pr.json" "$tmp/rv.json" "$3" "${6:-}" 2>&1); code=$?
  if [ "$code" = "$2" ] && { [ -z "${7:-}" ] || grep -q -- "$7" <<<"$out"; }; then echo "ok   $1"
  else echo "FAIL $1 (exit $code, want $2; out: $out)"; fail=1; fi
}

# DEV_FLOW off (or unset): today's rules, any base.
check "off: small to main" 0 "" "$(pr main chore/x size:small,stage:dev yes no)" '[]'
check "off: large to main (this PR, 010-1)" 0 "" "$(pr main chore/010-1 size:large,stage:dev yes no)" '[]'
check "off: value other than on is off" 0 "off" "$(pr main chore/x size:small,stage:dev yes yes)" '[]'
check "off: small with auto-merge" 0 "" "$(pr main chore/x size:small,stage:dev yes yes)" '[]'
check "off: large with auto-merge" 1 "" "$(pr main chore/x size:large,stage:dev yes yes)" '[]' "" "auto-merge"
check "off: no 관련 이슈 line" 1 "" "$(pr main chore/x size:small,stage:dev yes no $'no line')" '[]' "" "관련 이슈"
check "off: bad 관련 이슈 value" 1 "" "$(pr main chore/x size:small,stage:dev yes no $'- 관련 이슈: 나중에')" '[]' "" "관련 이슈"
check "off: 관련 이슈 없음" 0 "" "$(pr main chore/x size:small,stage:dev yes no "$NONE_BODY")" '[]'
check "off: two size labels" 1 "" "$(pr main chore/x size:small,size:large,stage:dev yes no)" '[]' "" "size:"
check "off: no stage label" 1 "" "$(pr main chore/x size:small yes no)" '[]' "" "stage:"
check "off: no milestone" 1 "" "$(pr main chore/x size:small,stage:dev no no)" '[]' "" "마일스톤"
check "off: release PR is held to today's rules" 1 "" "$(pr main release/20261201-1 release yes no)" '[]' "behind"

# DEV_FLOW on, base dev.
check "on/dev: small" 0 on "$(pr dev chore/x size:small,stage:code-review yes no)" '[]'
check "on/dev: small with auto-merge" 0 on "$(pr dev chore/x size:small,stage:code-review yes yes)" '[]'
check "on/dev: small needs no Approve" 0 on "$(pr dev chore/x size:small,stage:code-review yes no)" "[$(rev mzlikesb CHANGES_REQUESTED "$HEAD" 2026-11-28T10:00:00Z)]"
check "on/dev: no milestone" 1 on "$(pr dev chore/x size:small,stage:code-review no no)" '[]' "" "마일스톤"
check "on/dev: no size label" 1 on "$(pr dev chore/x stage:code-review yes no)" '[]' "" "size:"
check "on/dev: large without Approve" 1 on "$(pr dev feat/x size:large,stage:code-review yes no)" '[]' "" "Approve"
check "on/dev: large with head Approve" 0 on "$(pr dev feat/x size:large,stage:code-review yes no)" "[$APPROVE]"
check "on/dev: large, Approve on an older commit" 1 on "$(pr dev feat/x size:large,stage:code-review yes no)" "[$(rev mzlikesb APPROVED "$OLD" 2026-11-28T10:00:00Z)]" "" "Approve"
check "on/dev: large, Approve by someone else" 1 on "$(pr dev feat/x size:large,stage:code-review yes no)" "[$(rev chillingdaisy-worker1 APPROVED "$HEAD" 2026-11-28T10:00:00Z)]" "" "Approve"
check "on/dev: large, Approve then dismissed" 1 on "$(pr dev feat/x size:large,stage:code-review yes no)" "[$(rev mzlikesb DISMISSED "$HEAD" 2026-11-28T10:00:00Z)]" "" "Approve"
check "on/dev: large, Approve then changes requested" 1 on "$(pr dev feat/x size:large,stage:code-review yes no)" "[$APPROVE,$(rev mzlikesb CHANGES_REQUESTED "$HEAD" 2026-11-28T11:00:00Z)]" "" "Approve"
check "on/dev: large, Approve then a plain comment" 0 on "$(pr dev feat/x size:large,stage:code-review yes no)" "[$APPROVE,$(rev mzlikesb COMMENTED "$HEAD" 2026-11-28T11:00:00Z)]"
check "on/dev: large with auto-merge (even approved)" 1 on "$(pr dev feat/x size:large,stage:code-review yes yes)" "[$APPROVE]" "" "auto-merge"

# DEV_FLOW on, base dev, head main: squash-recovery PR (tasks R1c).
check "on/dev: main -> dev recovery with release label" 0 on "$(pr dev main release yes no "$NONE_BODY")" '[]'
check "on/dev: main -> dev recovery with size/stage too" 1 on "$(pr dev main release,size:small,stage:dev yes no "$NONE_BODY")" '[]' "" "release"
check "on/dev: main -> dev recovery with auto-merge" 1 on "$(pr dev main release yes yes "$NONE_BODY")" '[]' "" "auto-merge"
check "on/dev: main -> dev recovery from a fork's main is not the exception" 1 on "$(HEAD_REPO=someone/outpost pr dev main release yes no "$NONE_BODY")" '[]' "" "size:"
check "on/dev: main -> dev recovery with no head repo is not the exception" 1 on "$(pr dev main release yes no "$NONE_BODY" | jq '.head.repo = null')" '[]' "" "size:"
check "on/dev: main -> dev recovery without milestone" 1 on "$(pr dev main release no no "$NONE_BODY")" '[]' "" "마일스톤"

# DEV_FLOW on, base main: only release snapshots.
check "on/main: release snapshot" 0 on "$(pr main release/20261201-1 release yes no "$NONE_BODY")" '[]' behind
check "on/main: release snapshot equal to dev" 0 on "$(pr main release/20261201-1 release yes no "$NONE_BODY")" '[]' identical
check "on/main: release closing several issues" 0 on "$(pr main release/20261201-1 release yes no $'- 관련 이슈: Closes #121, Closes #130\n- 등급: 릴리스')" '[]' behind
check "on/main: release with Refs line" 0 on "$(pr main release/20261201-1 release yes no)" '[]' behind
check "on/main: release not an ancestor of dev (ahead)" 1 on "$(pr main release/20261201-1 release yes no "$NONE_BODY")" '[]' ahead "dev"
check "on/main: release diverged from dev" 1 on "$(pr main release/20261201-1 release yes no "$NONE_BODY")" '[]' diverged "dev"
check "on/main: release, ancestry unknown" 1 on "$(pr main release/20261201-1 release yes no "$NONE_BODY")" '[]' "" "dev"
check "on/main: ordinary branch" 1 on "$(pr main chore/x size:small,stage:dev yes no)" '[]' "" "release/"
check "on/main: release without release label" 1 on "$(pr main release/20261201-1 size:large,stage:dev yes no)" '[]' behind "release"
check "on/main: release with size label too" 1 on "$(pr main release/20261201-1 release,size:large yes no "$NONE_BODY")" '[]' behind "size:"
check "on/main: release with stage label too" 1 on "$(pr main release/20261201-1 release,stage:dev yes no "$NONE_BODY")" '[]' behind "stage:"
check "on/main: release without milestone" 1 on "$(pr main release/20261201-1 release no no "$NONE_BODY")" '[]' behind "마일스톤"
check "on/main: release without 관련 이슈 line" 1 on "$(pr main release/20261201-1 release yes no 'x')" '[]' behind "관련 이슈"
check "on/main: release with auto-merge" 1 on "$(pr main release/20261201-1 release yes yes "$NONE_BODY")" '[]' behind "auto-merge"

# Other bases (stacked PRs) keep today's rules.
check "on/other base: small" 0 on "$(pr feat/base chore/x size:small,stage:dev yes no)" '[]'

# Stage evidence (#162). Commits: H7 = head; DOCS = older, only docs changed since; CODE = older,
# code changed since; GONE = not in the head's history (force push); BIG = compare too large.
H7=${HEAD:0:7} DOCS=aaaaaaa CODE=bbbbbbb GONE=ddddddd BIG=eeeeeee
echo '{"status":"ahead","files":[{"filename":"docs/plans/012-tasks.md"},{"filename":"src/README.md"}]}' >"$tmp/gh/compare-$DOCS.json"
echo '{"status":"ahead","files":[{"filename":"docs/x.md"},{"filename":"src/ui/Panel.tsx"}]}' >"$tmp/gh/compare-$CODE.json"
echo '{"status":"diverged","files":[]}' >"$tmp/gh/compare-$GONE.json"
jq -n '{status:"ahead", files:[range(300) | {filename:"docs/n\(.).md"}]}' >"$tmp/gh/compare-$BIG.json"
echo '{"status":"ahead","files":[{"filename":"docs/ui.md","previous_filename":"src/ui/Old.tsx"}]}' >"$tmp/gh/compare-fffffff.json"
A=chillingdaisy-worker1
cm() { jq -n --arg l "$1" --arg b "$2" '{user:{login:$l},body:$b}'; }
qa() { cm "${3:-$A}" "## QA · 012-4 재확인 · $1"$'\n\n'"**판정: $2**"; }
art() { cm "${3:-$A}" "## neon art critique · \`$1\` · \`$2\`"$'\n\n## 판정'; }
play() { cm "${2:-$A}" "## 플레이테스트 · \`$1\`"$'\n\n결과 폴더: `pr-186-20261209-101010`'; }
preview() { cm "${2:-github-actions[bot]}" "<!-- preview-url -->"$'\n'"**Preview:** https://pr-186.example.dev"$'\n'"대상 커밋: \`$1\`"; }
SNAP=pr-186-snap-20261209-101010 RUN=pr-186-20261209-101010
S() { pr dev chore/x "size:small,stage:$1" yes yes; }
L() { pr dev feat/x "size:large,stage:$1" yes no; }
ev() { # ev <name> <want-exit> <pr> <files-csv> <comments> [want-substring]
  gh_reset; gh_files "$4"; gh_comments "$5"
  check "$1" "$2" on "$3" "[$APPROVE]" "" "${6:-}"
}
no_calls() { if [ -s "$tmp/gh/calls" ]; then echo "FAIL $1 (gh called: $(cat "$tmp/gh/calls"))"; fail=1; else echo "ok   $1"; fi; }
UI=src/ui/Panel.tsx
SMALL_OK="$(art "$H7" "$SNAP"),$(preview "$H7")"
LARGE_OK="$(qa "$H7" 통과),$(play "$H7"),$(art "$H7" "$RUN"),$(preview "$H7")"

# Small PRs that change the screen: snapshot critique + Preview at head (or only docs since).
ev "evidence: small ui, nothing" 1 "$(S code-review)" "$UI" "" "snapshot-critique.sh"
ev "evidence: small ui, no Preview" 1 "$(S code-review)" "$UI" "$(art "$H7" "$SNAP")" "preview-url"
ev "evidence: small ui, snapshot + Preview at head" 0 "$(S code-review)" "$UI" "$SMALL_OK"
ev "evidence: small ui, full-length head sha in comment" 0 "$(S code-review)" "$UI" "$(art "$HEAD" "$SNAP"),$(preview "$H7")"
ev "evidence: small ui, snapshot before a docs-only change" 0 "$(S code-review)" "$UI" "$(art $DOCS "$SNAP"),$(preview "$H7")"
ev "evidence: small ui, snapshot before a code change" 1 "$(S code-review)" "$UI" "$(art $CODE "$SNAP"),$(preview "$H7")" "$CODE"
ev "evidence: small ui, snapshot before a rename out of src/ui" 1 "$(S code-review)" "$UI" "$(art fffffff "$SNAP"),$(preview "$H7")" "스냅샷"
ev "evidence: small ui, snapshot before 300+ changed files" 1 "$(S code-review)" "$UI" "$(art $BIG "$SNAP"),$(preview "$H7")" "스냅샷"
ev "evidence: small ui, snapshot not in head history" 1 "$(S code-review)" "$UI" "$(art $GONE "$SNAP"),$(preview "$H7")" "스냅샷"
ev "evidence: small ui, unknown commit (404)" 1 "$(S code-review)" "$UI" "$(art 9999999 "$SNAP"),$(preview "$H7")" "스냅샷"
ev "evidence: small ui, newest snapshot decides" 1 "$(S code-review)" "$UI" "$(art "$H7" "$SNAP"),$(art $CODE "$SNAP"),$(preview "$H7")" "스냅샷"
ev "evidence: small ui, skipped critique still ran" 0 "$(S code-review)" "$UI" "$(cm $A "## neon art critique · \`$H7\` · \`$SNAP\` · skipped"),$(preview "$H7")"
ev "evidence: small ui, snapshot by someone else" 1 "$(S code-review)" "$UI" "$(art "$H7" "$SNAP" mzlikesb),$(preview "$H7")" "스냅샷"
ev "evidence: small ui, Preview comment by someone else" 1 "$(S code-review)" "$UI" "$(art "$H7" "$SNAP"),$(preview "$H7" $A)" "preview-url"
ev "evidence: small ui, Preview of an older code commit" 1 "$(S code-review)" "$UI" "$(art "$H7" "$SNAP"),$(preview $CODE)" "Preview"
ev "evidence: small ui, Preview before a docs-only change" 0 "$(S code-review)" "$UI" "$(art "$H7" "$SNAP"),$(preview $DOCS)"
ev "evidence: small scene" 1 "$(S code-review)" "src/scene/Base.tsx" "" "스냅샷"
ev "evidence: small index.css" 1 "$(S code-review)" "src/index.css" "" "스냅샷"
ev "evidence: small: docs inside src/ui and look-alike paths are not the screen" 0 "$(S code-review)" "src/ui/notes.md,src/uikit.css,src/indexcss.ts" ""
ev "evidence: small code off the screen" 0 "$(S code-review)" "src/net/socket.ts,worker/base.ts" ""
ev "evidence: small docs only" 0 "$(S code-review)" "docs/plans/012-tasks.md,AGENTS.md" ""
ev "evidence: small ui, CRLF header and an empty comment" 0 "$(S code-review)" "$UI" "$(cm $A "## neon art critique · \`$H7\` · \`$SNAP\`"$'\r\n\r\n## 판정'),$(jq -n '{user:{login:"chillingdaisy-worker1"},body:null}'),$(preview "$H7")"
ev "evidence: small ui, uppercase sha" 0 "$(S code-review)" "$UI" "$(art "$(tr a-f A-F <<<"$H7")" "$SNAP"),$(preview "$H7")"
ev "evidence: small ui, 6-char sha is not a commit" 1 "$(S code-review)" "$UI" "$(art "${H7:0:6}" "$SNAP"),$(preview "$H7")" "스냅샷"
for st in plan-review dev qa playtest; do
  ev "evidence: small ui at stage:$st needs nothing yet" 0 "$(S $st)" "$UI" ""
done
ev "evidence: small ui, draft (comparison) PR is exempt" 0 "$(S code-review | jq '.draft = true')" "$UI" ""
no_calls "evidence: draft reads nothing"
ev "evidence: small ui at stage:dev reads nothing" 0 "$(S dev)" "$UI" ""
no_calls "evidence: stage:dev reads nothing"

# Large PRs: QA pass from stage:playtest on; playtest + art critique + Preview at code review.
for st in plan-review dev qa; do
  ev "evidence: large code at stage:$st needs nothing yet" 0 "$(L $st)" "src/net/socket.ts" ""
done
ev "evidence: large code at playtest, no QA" 1 "$(L playtest)" "src/net/socket.ts" "" "QA"
ev "evidence: large code at playtest, QA pass" 0 "$(L playtest)" "src/net/socket.ts" "$(qa $CODE 통과)"
ev "evidence: large code at code-review, QA pass on an older commit" 0 "$(L code-review)" "worker/base.ts" "$(qa $CODE 통과)"
ev "evidence: large code, last QA rejected" 1 "$(L code-review)" "worker/base.ts" "$(qa $CODE 통과),$(qa "$H7" 반려)" "반려"
ev "evidence: large code, rejected then passed" 0 "$(L code-review)" "worker/base.ts" "$(qa $CODE 반려),$(qa "$H7" 통과)"
ev "evidence: large code, QA not in head history" 1 "$(L code-review)" "worker/base.ts" "$(qa $GONE 통과)" "QA"
ev "evidence: large code, QA by someone else" 1 "$(L code-review)" "worker/base.ts" "$(qa "$H7" 통과 mzlikesb)" "QA"
ev "evidence: large plan PR (docs only)" 0 "$(L code-review)" "docs/plans/013-x.md" ""
ev "evidence: large ui at playtest, QA only" 0 "$(L playtest)" "$UI" "$(qa "$H7" 통과)"
ev "evidence: large ui, all evidence" 0 "$(L code-review)" "$UI" "$LARGE_OK"
ev "evidence: large ui, playtest and critique on an older code commit" 0 "$(L code-review)" "$UI" "$(qa "$H7" 통과),$(play $CODE),$(art $CODE "$RUN"),$(preview "$H7")"
ev "evidence: large ui, no playtest summary" 1 "$(L code-review)" "$UI" "$(qa "$H7" 통과),$(art "$H7" "$RUN"),$(preview "$H7")" "플레이테스트"
ev "evidence: large ui, only a snapshot critique" 1 "$(L code-review)" "$UI" "$(qa "$H7" 통과),$(play "$H7"),$(art "$H7" "$SNAP"),$(preview "$H7")" "neon-art-critique.sh"
ev "evidence: large ui, playtest not in head history" 1 "$(L code-review)" "$UI" "$(qa "$H7" 통과),$(play $GONE),$(art "$H7" "$RUN"),$(preview "$H7")" "플레이테스트"
ev "evidence: large ui, Preview of an older code commit" 1 "$(L code-review)" "$UI" "$(qa "$H7" 통과),$(play "$H7"),$(art "$H7" "$RUN"),$(preview $CODE)" "Preview"
ev "evidence: large ui, nothing (all four named)" 1 "$(L code-review)" "$UI" "" "QA"
out=$(bash pr-check.sh "$tmp/pr.json" "$tmp/rv.json" on 2>&1)
for want in QA 플레이테스트 neon-art-critique.sh preview-url; do
  if grep -q -- "$want" <<<"$out"; then echo "ok   evidence: missing list names $want"; else echo "FAIL evidence: missing list lacks $want ($out)"; fail=1; fi
done

# Deferral (decision 12/9): '## 플레이테스트 · <SHA> · 미룸(<사유>)' stands in for the playtest summary and
# its art critique, at head or with only docs since; QA and Preview are still needed.
defer() { cm "${3:-$A}" "## 플레이테스트 · \`$1\` · $2"$'\n\n배치가 꺼져 플레이 가능한 기능이 없다'; }
QP="$(qa "$H7" 통과),$(preview "$H7")"
ev "defer: at head with a reason" 0 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸(배치 꺼짐, 012-3b에서)')"
ev "defer: reason containing ' · '" 0 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸(배치 꺼짐 · 012-3b에서)')"
ev "defer: empty reason" 1 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸()')" "미룸 사유"
ev "defer: blank reason" 1 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸(   )')" "미룸 사유"
ev "defer: no parentheses" 1 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸')" "미룸 사유"
ev "defer: before a docs-only change" 0 "$(L code-review)" "$UI" "$QP,$(defer $DOCS '미룸(배치 꺼짐)')"
ev "defer: before a code change" 1 "$(L code-review)" "$UI" "$QP,$(defer $CODE '미룸(배치 꺼짐)')" "미룸 표식($CODE)"
ev "defer: not in head history" 1 "$(L code-review)" "$UI" "$QP,$(defer $GONE '미룸(배치 꺼짐)')" "미룸 표식"
ev "defer: by someone else" 1 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸(배치 꺼짐)' mzlikesb)" "플레이테스트 요약"
ev "defer: a blank one is not a playtest summary" 1 "$(L code-review)" "$UI" "$QP,$(defer "$H7" '미룸()'),$(art "$H7" "$RUN")" "미룸 사유"
ev "defer: real playtest evidence wins over a blank deferral" 0 "$(L code-review)" "$UI" "$LARGE_OK,$(defer "$H7" '미룸()')"
ev "defer: still needs QA" 1 "$(L code-review)" "$UI" "$(preview "$H7"),$(defer "$H7" '미룸(x)')" "QA"
ev "defer: still needs Preview" 1 "$(L code-review)" "$UI" "$(qa "$H7" 통과),$(defer "$H7" '미룸(x)')" "preview-url"
ev "defer: QA re-check by the planner is not QA" 1 "$(L code-review)" "$UI" "$(qa $CODE 반려),$(cm $A "기획 재확인(\`$H7\`): 막는 문제 해소"),$(preview "$H7"),$(defer "$H7" '미룸(x)')" "QA 반려"

# Fail closed: evidence that cannot be read is missing evidence.
FAKE_GH_FAIL=1 ev "evidence: gh fails" 1 "$(S code-review)" "$UI" "" "읽지 못했"
ev "evidence: release PR reads nothing" 0 "$(pr dev main release yes no "$NONE_BODY")" "$UI" ""
no_calls "evidence: release reads nothing"
ev "evidence: two stage labels report only the label" 1 "$(pr dev chore/x size:small,stage:dev,stage:code-review yes no)" "$UI" "" "stage:"
no_calls "evidence: bad stage labels read nothing"

exit "$fail"
