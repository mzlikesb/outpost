#!/usr/bin/env bash
# Re-runs the PR head's latest pr-check run after stage evidence was left as a comment (#162).
# Comments are not pull_request events, so pr-check does not re-judge on its own.
# A failed (or timed-out) latest run is re-run with --failed; any other run is left (a cancelled
# one does not block a merge, as in pr-check-rerun.jq).
# Usage: scripts/pr-check-rerun.sh <pr-number>. Waits up to PR_CHECK_RERUN_WAIT seconds (180) for
# a running run. Exits non-zero when gh fails or the run never finishes; callers that post
# evidence treat that as a warning.
set -euo pipefail
pr=${1:?usage: scripts/pr-check-rerun.sh <pr-number>}
[[ "$pr" =~ ^[0-9]+$ ]] || { echo "pr-check-rerun: PR 번호가 아니다: $pr" >&2; exit 2; }

head=$(gh pr view "$pr" --json headRefOid -q .headRefOid)
latest() {
  gh run list --workflow pr-check.yml --commit "$head" --limit 1 \
    --json databaseId,status,conclusion -q '.[0] | "\(.databaseId) \(.status) \(.conclusion)"'
}
# A run still going may have read the comments before ours: wait for it, then judge it.
wait_s=${PR_CHECK_RERUN_WAIT:-180}
while :; do
  row=$(latest)
  if [ -z "$row" ] || [ "$row" = "null null null" ]; then
    echo "pr-check-rerun: head ${head:0:7}에 pr-check 실행이 없다. 건너뜀"
    exit 0
  fi
  read -r id status conclusion <<<"$row"
  [[ "$id" =~ ^[0-9]+$ ]] || { echo "pr-check-rerun: 잘못된 실행 id: $id" >&2; exit 1; }
  [ "$status" != completed ] || break
  if [ "$wait_s" -le 0 ]; then
    echo "pr-check-rerun: 실행 $id 이 아직 $status 다. 끝난 뒤 다시 실행하라" >&2
    exit 1
  fi
  sleep 10; wait_s=$((wait_s - 10))
done
case "$conclusion" in
  failure | timed_out)
    gh run rerun "$id" --failed
    echo "pr-check-rerun: 실행 $id ($conclusion) 을 다시 돌린다 (head ${head:0:7})"
    ;;
  *) echo "pr-check-rerun: 실행 $id 은 $conclusion. 그대로 둔다" ;;
esac
