#!/usr/bin/env bash
# Scripts the docs call directly as `scripts/X.sh` must carry the executable bit (#190: pr-check-rerun.sh
# was committed 100644 and failed with "Permission denied"). Checked on the git index, so a checkout
# that drops modes does not hide it. Exempt: *.test.sh (run through `bash` by run-tests.sh) and
# the sourced helpers (neon-lib.sh, hooks/lib.sh).
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
while read -r mode _ _ path; do
  case "$path" in
    scripts/*.test.sh | scripts/neon-lib.sh | scripts/hooks/lib.sh) continue ;;
    scripts/*.sh | scripts/hooks/*.sh) ;;
    *) continue ;;
  esac
  if [ "$mode" != "100755" ]; then
    echo "FAIL $path 실행 비트가 없습니다(mode $mode): git update-index --chmod=+x $path"
    fail=1
  fi
done < <(git ls-files -s scripts)
[ "$fail" -eq 0 ] && echo "ok: scripts/*.sh 실행 비트"
exit "$fail"
