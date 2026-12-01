#!/usr/bin/env bash
# Checks pr-check-rerun.jq on fake workflow runs (no network, #135).
set -uo pipefail
cd "$(dirname "$0")"
fail=0
HEAD=c9eb9795374a1b2c3d4e5f60718293a4b5c6d7e8
OLD=1111111222222233333334444444555555566666
REPO=mzlikesb/outpost
# run <id> <event> <conclusion> <attempt> <created> [sha] [branch] [repo] [status]
run() {
  jq -n --argjson id "$1" --arg e "$2" --arg c "$3" --argjson a "$4" --arg t "$5" \
    --arg sha "${6:-$HEAD}" --arg b "${7:-fix/1-x}" --arg repo "${8:-$REPO}" --arg s "${9:-completed}" \
    '{id:$id,event:$e,status:$s,conclusion:(if $c == "" then null else $c end),run_attempt:$a,created_at:$t,
      head_sha:$sha,head_branch:$b,head_repository:{full_name:$repo}}'
}
check() { # check <name> <want: run id or empty> <runs-array> [current-run-id]
  local got
  got=$(jq -n -r --argjson runs "$3" --arg head "$HEAD" --arg branch fix/1-x --arg repo "$REPO" \
    --argjson current "${4:-999}" '{runs: $runs, head: $head, branch: $branch, repo: $repo, current: $current}' |
    jq -r -f pr-check-rerun.jq)
  if [ "$got" = "$2" ]; then echo "ok   $1"; else echo "FAIL $1 (got '$got', want '$2')"; fail=1; fi
}
T1=2026-12-01T09:00:00Z T2=2026-12-01T09:10:00Z T3=2026-12-01T09:20:00Z

check "no runs -> nothing" "" '[]'
check "only successes -> nothing" "" "[$(run 1 pull_request success 1 $T1),$(run 2 pull_request_review success 1 $T2)]"
check "one failure on head -> that run" 5 "[$(run 5 pull_request failure 1 $T1),$(run 6 pull_request_review success 1 $T2)]"
check "oldest failure first (one per round, so the queue never cancels them)" 7 \
  "[$(run 8 pull_request_review failure 1 $T2),$(run 7 pull_request failure 1 $T1),$(run 9 pull_request failure 1 $T3)]"
check "timed_out counts as a failure" 10 "[$(run 10 pull_request timed_out 1 $T1)]"
check "cancelled does not block a merge -> left alone" "" "[$(run 11 pull_request cancelled 1 $T1)]"
check "failure on an older head -> nothing" "" "[$(run 12 pull_request failure 1 $T1 "$OLD")]"
check "same head from another branch -> nothing" "" "[$(run 13 pull_request failure 1 $T1 "$HEAD" other/branch)]"
check "same head from a fork -> nothing" "" "[$(run 14 pull_request failure 1 $T1 "$HEAD" fix/1-x someone/outpost)]"
check "the current run itself -> nothing" "" "[$(run 15 pull_request failure 1 $T1)]" 15
check "still running (rerun already queued) -> nothing" "" "[$(run 16 pull_request '' 2 $T1 "$HEAD" fix/1-x "$REPO" in_progress)]"
check "other events -> nothing" "" "[$(run 17 workflow_dispatch failure 1 $T1)]"
# Loop guard: automation reruns a run at most twice (attempt 3 is the last).
check "attempt 2 failure -> rerun once more" 18 "[$(run 18 pull_request failure 2 $T1)]"
check "attempt 3 failure -> stop (loop guard)" "" "[$(run 19 pull_request failure 3 $T1)]"
check "guarded run skipped, next one picked" 21 "[$(run 20 pull_request failure 3 $T1),$(run 21 pull_request failure 1 $T2)]"
check "upper-case head sha in input still matches" 22 \
  "[$(run 22 pull_request failure 1 $T1 "$(tr a-f A-F <<<"$HEAD")")]"
exit $fail
