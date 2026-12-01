#!/usr/bin/env bash
# Two lists, each compared with its AGENTS.md section:
# - .github/CODEOWNERS (code owner Approve, even into `dev`) = "보호 경로": only /.github/, owned
#   by the user. Workflows run from the PR branch, so a small PR could weaken its own checks.
# - .github/harness-paths (listed in the release body for the user's release Approve, read by
#   scripts/release-notes.sh) = "하네스 경로". Every tracked root entry must be either a harness
#   path or listed as non-harness below.
# Also checks the comparison itself on broken fixtures.
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

# Root entries that are not harness (game code and docs). A new root file must go here or into
# the harness list (.github/harness-paths + AGENTS.md).
NON_HARNESS='.dev.vars.example .gitignore CREDITS.md README.md index.html docs/ public/ shared/ src/ worker/'

rules() { grep -vE '^\s*(#|$)' "$1"; }
paths() { rules "$1" | awk '{print $1}' | LC_ALL=C sort; }
owners_bad() { rules "$1" | awk 'NF != 2 || $2 != "@mzlikesb"'; }
harness_bad() { rules "$1" | awk 'NF != 1'; }
agents_list() { # agents_list <marker> <agents.md>
  sed -n "/<!-- $1:start -->/,/<!-- $1:end -->/p" "$2" |
    sed -nE 's/^- `([^`]+)`.*$/\1/p' | LC_ALL=C sort
}
same_lists() { # same_lists <file> <marker> <agents.md>
  local a b
  a=$(paths "$1"); b=$(agents_list "$2" "$3")
  [ -n "$a" ] && [ "$a" = "$b" ]
}
covered() { # covered <root entry, dirs end in />: harness pattern or non-harness list
  local e=$1 p g
  for g in $NON_HARNESS; do [ "$e" = "$g" ] && return 0; done
  while IFS= read -r p; do
    g=${p#/}; g=${g#\*\*/}
    # shellcheck disable=SC2053 # glob match on purpose
    [[ $e == $g ]] && return 0
  done < <(paths .github/harness-paths)
  return 1
}
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }

# CODEOWNERS: /.github/ only, owned by the user.
if [ "$(paths .github/CODEOWNERS)" = "/.github/" ]; then ok "CODEOWNERS covers /.github/ only"
else bad "CODEOWNERS must be /.github/ only: $(paths .github/CODEOWNERS | tr '\n' ' ')"; fi
if same_lists .github/CODEOWNERS protected-paths AGENTS.md; then ok "CODEOWNERS = AGENTS.md 보호 경로"
else bad "CODEOWNERS and AGENTS.md 보호 경로 differ:"; diff <(paths .github/CODEOWNERS) <(agents_list protected-paths AGENTS.md); fi
b=$(owners_bad .github/CODEOWNERS)
if [ -z "$b" ]; then ok "every rule is owned by @mzlikesb only"; else bad "rules with other owners: $b"; fi

# harness-paths: same list as AGENTS.md, bare patterns, covers every root entry.
if [ -f .github/harness-paths ]; then ok ".github/harness-paths exists"; else bad ".github/harness-paths is missing"; fi
if same_lists .github/harness-paths harness-paths AGENTS.md; then ok "harness-paths = AGENTS.md 하네스 경로"
else bad "harness-paths and AGENTS.md 하네스 경로 differ:"; diff <(paths .github/harness-paths) <(agents_list harness-paths AGENTS.md); fi
b=$(harness_bad .github/harness-paths)
if [ -z "$b" ]; then ok "harness-paths lines are bare patterns"; else bad "harness-paths lines with extra fields: $b"; fi

missing=""
while IFS= read -r e; do
  covered "$e" || missing="$missing $e"
done < <(git ls-files | awk -F/ '{ if (NF > 1) print $1 "/"; else print $1 }' | LC_ALL=C sort -u)
if [ -z "$missing" ]; then ok "every tracked root entry is harness or listed as non-harness"
else bad "root entries in neither list:$missing"; fi

for must in .github/ scripts/ AGENTS.md package.json tsconfig.json vite.config.ts vitest.config.ts wrangler.jsonc .oxlintrc.json .prettierrc.json .nvmrc; do
  covered "$must" || bad "$must is not a harness path"
done
ok "harness and build config are harness paths"
for p in '**/.oxlintrc*' '**/.prettierrc*' '**/.prettierignore'; do
  paths .github/harness-paths | grep -qxF "$p" || bad "$p is not a harness path at any depth"
done
ok "lint/format config is a harness path in subfolders too"

# The comparison itself catches drift.
cp .github/harness-paths "$tmp/H"; cp AGENTS.md "$tmp/A.md"
grep -v '^/GEMINI.md$' .github/harness-paths >"$tmp/H-missing"
if same_lists "$tmp/H-missing" harness-paths "$tmp/A.md"; then bad "self-test: missing harness-paths line not caught"; else ok "self-test: missing harness-paths line"; fi
sed 's#^- `/.nvmrc`#- `/.nvmrc-x`#' AGENTS.md >"$tmp/A-renamed.md"
if same_lists "$tmp/H" harness-paths "$tmp/A-renamed.md"; then bad "self-test: renamed AGENTS.md entry not caught"; else ok "self-test: renamed AGENTS.md entry"; fi
printf '/.github/ @mzlikesb\n/scripts/ @mzlikesb\n' >"$tmp/CO-wide"
if same_lists "$tmp/CO-wide" protected-paths "$tmp/A.md"; then bad "self-test: extra CODEOWNERS line not caught"; else ok "self-test: extra CODEOWNERS line"; fi
printf '/x/ @mzlikesb someone\n/y/ @other\n' >"$tmp/CO-owners"
if [ "$(owners_bad "$tmp/CO-owners" | wc -l | tr -d ' ')" = 2 ]; then ok "self-test: wrong owners"; else bad "self-test: wrong owners not caught"; fi
printf '/x/\n/y/ @mzlikesb\n' >"$tmp/H-owner"
if [ "$(harness_bad "$tmp/H-owner" | wc -l | tr -d ' ')" = 1 ]; then ok "self-test: owner in harness-paths"; else bad "self-test: owner in harness-paths not caught"; fi
if same_lists /dev/null protected-paths /dev/null; then bad "self-test: empty lists pass"; else ok "self-test: empty lists fail"; fi

exit "$fail"
