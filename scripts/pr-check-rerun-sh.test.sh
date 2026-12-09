#!/usr/bin/env bash
# Checks pr-check-rerun.sh (re-judge after evidence comments, #162) with a fake gh.
# pr-check-rerun.test.sh is the workflow's pr-check-rerun.jq; this file is the agent helper.
set -uo pipefail
cd "$(dirname "$0")"
fail=0
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
cat >"$tmp/bin/gh" <<'GH'
#!/usr/bin/env bash
# FAKE_RUNS: rows separated by "|", one per `run list` call (the last one repeats).
echo "$*" >>"$FAKE_DIR/log"
case "$1 $2" in
  "pr view") [ -z "${FAKE_PR_FAIL:-}" ] || exit 1; echo "c9eb9795374a1b2c3d4e5f60718293a4b5c6d7e8 ${FAKE_BASE:-main}" ;;
  "api repos/{owner}/{repo}/commits/c9eb9795374a1b2c3d4e5f60718293a4b5c6d7e8/statuses") [ -z "${FAKE_API_FAIL:-}" ] || exit 1; echo "${FAKE_STATUS:-success}" ;;
  "run list")
    [ -z "${FAKE_LIST_FAIL:-}" ] || { case "$*" in *"$FAKE_LIST_FAIL"*) exit 1 ;; esac; }
    # codex-gate runs come from FAKE_GATE_RUNS (own counter); default: none
    pre=""; runs=$FAKE_RUNS
    case "$*" in *codex-gate.yml*) pre=g; runs=${FAKE_GATE_RUNS:-} ;; esac
    n=$(cat "$FAKE_DIR/${pre}n" 2>/dev/null || echo 0); echo $((n + 1)) >"$FAKE_DIR/${pre}n"
    IFS='|' read -r -a rows <<<"$runs"
    i=$n; [ "$i" -lt "${#rows[@]}" ] || i=$((${#rows[@]} - 1))
    if [ "$i" -ge 0 ]; then printf "%s\n" "${rows[$i]}"; fi ;;
  "run rerun") [ -z "${FAKE_RERUN_FAIL:-}" ] || exit 1 ;;
esac
GH
cat >"$tmp/bin/sleep" <<'SL'
#!/usr/bin/env bash
echo "sleep $*" >>"$FAKE_DIR/log"
SL
chmod +x "$tmp/bin/gh" "$tmp/bin/sleep"
export PATH="$tmp/bin:$PATH" FAKE_DIR="$tmp"

check() { # check <name> <want-exit> <runs> <want rerun line or "none"> [pr]
  rm -f "$tmp/log" "$tmp/n" "$tmp/gn"
  local code got
  FAKE_RUNS="$3" FAKE_GATE_RUNS="${GATE:-}" bash pr-check-rerun.sh "${5:-187}" >"$tmp/out" 2>&1; code=$?
  got=$(grep '^run rerun' "$tmp/log" 2>/dev/null || echo none)
  if [ "$code" = "$2" ] && [ "$got" = "$4" ]; then echo "ok   $1"
  else echo "FAIL $1 (exit $code want $2; rerun [$got] want [$4]; out: $(cat "$tmp/out"))"; fail=1; fi
}

check "failed latest run is re-run (failed jobs only)" 0 "41 completed failure" "run rerun 41 --failed"
check "timed-out run is re-run" 0 "42 completed timed_out" "run rerun 42 --failed"
check "passing run is left" 0 "43 completed success" none
check "cancelled run is left (does not block a merge)" 0 "44 completed cancelled" none
check "running run: wait, then re-run its failure" 0 "45 in_progress null|45 queued null|45 completed failure" "run rerun 45 --failed"
check "running run: wait, then leave its success" 0 "46 in_progress null|46 completed success" none
PR_CHECK_RERUN_WAIT=20 check "running run past the wait is an error" 1 "47 in_progress null" none
grep -c '^sleep' "$tmp/log" | grep -qx 2 && echo "ok   waits in 10s steps up to the limit" || { echo "FAIL sleep count: $(cat "$tmp/log")"; fail=1; }
check "no run on head" 0 "" none
check "no run on head (null row)" 0 "null null null" none
check "bad run id is refused" 1 "x1 completed failure" none
check "not a PR number" 2 "41 completed failure" none "12;x"
FAKE_RERUN_FAIL=1 check "rerun error is an error" 1 "41 completed failure" "run rerun 41 --failed"
FAKE_PR_FAIL=1 check "gh pr view error is an error" 1 "41 completed failure" none
check "looks up the head commit's pr-check runs" 0 "41 completed success" none
grep -q -- 'run list --workflow pr-check.yml --commit c9eb9795374a1b2c3d4e5f60718293a4b5c6d7e8' "$tmp/log" &&
  echo "ok   run list args" || { echo "FAIL run list args: $(cat "$tmp/log")"; fail=1; }

# codex-gate (#199): the pr-check run is green so only the gate decides
GATE="61 completed failure" check "gate: failed latest run is re-run (failed jobs)" 0 "43 completed success" "run rerun 61 --failed"
GATE="62 completed success" FAKE_STATUS=pending check "gate: green run but pending status is re-run whole" 0 "43 completed success" "run rerun 62"
GATE="63 completed success" FAKE_STATUS=none check "gate: green run, no status yet is re-run" 0 "43 completed success" "run rerun 63"
GATE="64 completed success" FAKE_STATUS=success check "gate: green run and success status is left" 0 "43 completed success" none
GATE="65 completed cancelled" check "gate: cancelled run is left" 0 "43 completed success" none
GATE="66 in_progress null|66 completed success" FAKE_STATUS=pending check "gate: running run: wait, then re-run on pending" 0 "43 completed success" "run rerun 66"
GATE="67 in_progress null|67 completed success" FAKE_STATUS=success check "gate: running run: wait, then leave on success" 0 "43 completed success" none
PR_CHECK_RERUN_WAIT=0 GATE="68 in_progress null" check "gate: running past the wait is an error" 1 "43 completed success" none
GATE="" check "gate: no run is skipped" 0 "43 completed success" none
GATE="x9 completed failure" check "gate: bad run id is refused" 1 "43 completed success" none
GATE="69 completed success" FAKE_STATUS=pending FAKE_BASE=dev check "gate: dev base checks codex-reviewed-dev" 0 "43 completed success" "run rerun 69"
grep -q 'commits/c9eb9795374a1b2c3d4e5f60718293a4b5c6d7e8/statuses' "$tmp/log" && grep -q 'codex-reviewed-dev' "$tmp/log" &&
  echo "ok   dev base context in query" || { echo "FAIL dev context: $(cat "$tmp/log")"; fail=1; }
GATE="70 completed success" FAKE_STATUS=pending check "gate: main base checks codex-reviewed" 0 "43 completed success" "run rerun 70"
grep -q 'codex-reviewed"' "$tmp/log" && ! grep -q 'codex-reviewed-dev' "$tmp/log" &&
  echo "ok   main base context in query" || { echo "FAIL main context: $(cat "$tmp/log")"; fail=1; }
GATE="71 completed failure" check "both failed: pr-check and gate are re-run" 0 "41 completed failure" "run rerun 41 --failed
run rerun 71 --failed"
GATE="72 completed failure" FAKE_RERUN_FAIL=1 check "gate rerun error is an error" 1 "43 completed success" "run rerun 72 --failed"

# a failing lookup is an error, not "no run" (#200 Codex P2)
FAKE_LIST_FAIL=pr-check.yml check "run list error (pr-check) is an error" 1 "" none
GATE="73 completed failure" FAKE_LIST_FAIL=pr-check.yml check "run list error (pr-check): gate still handled" 1 "" "run rerun 73 --failed"
GATE="" FAKE_LIST_FAIL=codex-gate.yml check "run list error (gate) is an error, pr-check still handled" 1 "41 completed failure" "run rerun 41 --failed"
GATE="74 completed success" FAKE_API_FAIL=1 check "status lookup error is an error, no rerun" 1 "43 completed success" none

exit "$fail"
