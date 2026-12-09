#!/usr/bin/env bash
# AGENTS.md must not grow past MAX_BYTES (#161). The cap is the size when it was set; a new
# rule has to be paid for by trimming the same amount elsewhere. Raising MAX_BYTES is a
# user decision, not a fix for a failing test.
# Also checks the comparison itself at the boundary (exactly the cap, one byte over).
set -uo pipefail
cd "$(dirname "$0")/.."
MAX_BYTES=35371
fail=0
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

size_check() { # size_check <file> <max>: prints the failure message, exits 1 when over
  local size
  size=$(wc -c <"$1" | tr -d ' ')
  if [ "$size" -gt "$2" ]; then
    echo "$1 이 ${size}바이트로 상한 ${2}바이트를 $((size - $2))바이트 넘었습니다. 규칙을 더하려면 같은 만큼 줄이세요."
    return 1
  fi
}

expect() { # expect <name> <want-exit> <file> <max> [want-substring]
  local out code
  out=$(size_check "$3" "$4"); code=$?
  if [ "$code" = "$2" ] && { [ -z "${5:-}" ] || grep -q -- "$5" <<<"$out"; }; then echo "ok   $1"
  else echo "FAIL $1 (exit $code, want $2; out: $out)"; fail=1; fi
}

printf '%010d' 0 >"$tmp/ten" # 10 bytes
expect "exactly the cap passes" 0 "$tmp/ten" 10
expect "one byte over fails" 1 "$tmp/ten" 9 "같은 만큼 줄이세요"
expect "over message names the excess" 1 "$tmp/ten" 9 "1바이트 넘었습니다"
printf '가' >"$tmp/ko" # 3 bytes in UTF-8: bytes, not characters
expect "counts bytes, not characters" 1 "$tmp/ko" 2

if out=$(size_check AGENTS.md "$MAX_BYTES"); then echo "ok   AGENTS.md within ${MAX_BYTES} bytes"
else echo "FAIL $out"; fail=1; fi

exit "$fail"
