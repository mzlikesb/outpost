#!/usr/bin/env bash
# Re-runs the PR head's latest pr-check (and codex-gate, #199) run after stage evidence was left as a comment (#162).
# Comments are not pull_request events, so pr-check does not re-judge on its own.
# A failed (or timed-out) latest run is re-run with --failed; any other run is left (a cancelled
# one does not block a merge, as in pr-check-rerun.jq).
# Usage: scripts/pr-check-rerun.sh <pr-number>. Waits up to PR_CHECK_RERUN_WAIT seconds (180) for
# a running run. Exits non-zero when gh fails or the run never finishes; callers that post
# evidence treat that as a warning.
set -euo pipefail
pr=${1:?usage: scripts/pr-check-rerun.sh <pr-number>}
[[ "$pr" =~ ^[0-9]+$ ]] || { echo "pr-check-rerun: PR 번호가 아니다: $pr" >&2; exit 2; }

# Also re-runs the head's latest codex-gate run: an inline reply is not an event codex-gate hears
# (#199), so the status would stay pending. The run re-reads the PR, so a re-run judges the head anew.
# Every gh call below is checked on its own: rerun_latest runs left of `||`, where set -e is off,
# so a failed lookup would otherwise read as "no run" (empty output) and exit 0.
pr_info=$(gh pr view "$pr" --json headRefOid,baseRefName -q '"\(.headRefOid) \(.baseRefName)"') || exit 1
read -r head base <<<"$pr_info"
[ "$base" = dev ] && gate_ctx=codex-reviewed-dev || gate_ctx=codex-reviewed

# rerun_latest <workflow> <status context or "">: judge the latest run on the head.
# A failed run is re-run with --failed. A successful run is left, except codex-gate whose status is
# not success (the judge ends green while posting pending): that run is re-run whole.
rerun_latest() {
  local wf=$1 ctx=$2 row id status conclusion state wait_s=${PR_CHECK_RERUN_WAIT:-180}
  # A run still going may have read the comments before ours: wait for it, then judge it.
  while :; do
    row=$(gh run list --workflow "$wf" --commit "$head" --limit 1 \
      --json databaseId,status,conclusion -q '.[0] | "\(.databaseId) \(.status) \(.conclusion)"') || return 1
    if [ -z "$row" ] || [ "$row" = "null null null" ]; then
      echo "pr-check-rerun: head ${head:0:7}에 $wf 실행이 없다. 건너뜀"
      return 0
    fi
    read -r id status conclusion <<<"$row"
    [[ "$id" =~ ^[0-9]+$ ]] || { echo "pr-check-rerun: 잘못된 실행 id: $id" >&2; return 1; }
    [ "$status" != completed ] || break
    if [ "$wait_s" -le 0 ]; then
      echo "pr-check-rerun: 실행 $id 이 아직 $status 다. 끝난 뒤 다시 실행하라" >&2
      return 1
    fi
    sleep 10; wait_s=$((wait_s - 10))
  done
  case "$conclusion" in
    failure | timed_out)
      gh run rerun "$id" --failed || return 1
      echo "pr-check-rerun: $wf 실행 $id ($conclusion) 을 다시 돌린다 (head ${head:0:7})"
      ;;
    success)
      if [ -n "$ctx" ]; then
        state=$(gh api "repos/{owner}/{repo}/commits/$head/statuses" \
          -q "[.[] | select(.context == \"$ctx\")][0].state // \"none\"") || return 1
        if [ "$state" != success ]; then
          gh run rerun "$id" || return 1
          echo "pr-check-rerun: $wf 실행 $id 은 success지만 $ctx 가 $state. 다시 돌린다 (head ${head:0:7})"
          return 0
        fi
      fi
      echo "pr-check-rerun: $wf 실행 $id 은 $conclusion. 그대로 둔다"
      ;;
    *) echo "pr-check-rerun: $wf 실행 $id 은 $conclusion. 그대로 둔다" ;;
  esac
}

rc=0
rerun_latest pr-check.yml "" || rc=1
rerun_latest codex-gate.yml "$gate_ctx" || rc=1
exit "$rc"
