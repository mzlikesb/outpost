#!/usr/bin/env bash
# Drafts the body of a dev → main release PR (plan 010 E) on stdout: the PRs in the release
# (from the "(#N)" of each squash commit on dev's first-parent line), their grade (size:*
# label), the issues their "- 관련 이슈:" lines close (Closes/Fixes/Resolves #N, gathered as
# "Closes #a, Closes #b" so the merge into main closes them), whether each touched a harness path (.github/harness-paths at the release head, or
# .github/CODEOWNERS when the head predates that file), the
# template lines pr-check reads, and where to look (release PR Preview, staging).
# Read-only: git and `gh pr view`. Run it in a checkout that has fetched origin.
# Usage: release-notes.sh --milestone <name> [--base <ref>] [--head <ref>]
#   --base       what is already released (default origin/main)
#   --head       the commit being released, e.g. the release/* snapshot (default origin/dev)
#   --milestone  milestone named in the body (required: a release PR needs one)
# The range is head's first-parent line from merge-base(base, head). After an accidental squash
# release, the commits whose tree that squash carries (and all before them) count as shipped, so
# PRs merged into dev before the main → dev recovery merge are still listed and shipped ones are
# not listed again (#133).
# Exit 1 when head has nothing that base lacks, 2 on bad arguments or refs.
set -uo pipefail

STAGING_URL=${STAGING_URL:-https://dev-outpost.mintzzzzz42.workers.dev}
base=origin/main head=origin/dev milestone=""
usage="release-notes.sh --milestone <이름> [--base <ref>] [--head <ref>]"
while [ $# -gt 0 ]; do
  case "$1" in
    --base | --head | --milestone) [ $# -ge 2 ] || { echo "$1에 값이 없다 ($usage)" >&2; exit 2; } ;;
  esac
  case "$1" in
    --base) base=${2:-}; shift 2 ;;
    --head) head=${2:-}; shift 2 ;;
    --milestone) milestone=${2:-}; shift 2 ;;
    *) echo "알 수 없는 인자: $1 ($usage)" >&2; exit 2 ;;
  esac
done
[ -n "$milestone" ] || { echo "--milestone이 필요하다. 릴리스 PR은 마일스톤이 필수다 ($usage)" >&2; exit 2; }
for r in "$base" "$head"; do
  git rev-parse -q --verify "$r^{commit}" >/dev/null || { echo "커밋을 찾지 못했다: $r (git fetch origin 했는지 확인)" >&2; exit 2; }
done
head_sha=$(git rev-parse "$head^{commit}")

fork=$(git merge-base "$base" "$head_sha") || { echo "$base와 $head_sha의 공통 조상이 없다" >&2; exit 2; }
# head's first-parent line that base lacks. An accidental squash release on base copies dev's
# tree without its commits, so those commits still look unreleased: drop every candidate up to
# the last one whose tree a squash commit on base (one parent) carries, unless that squash is
# already its ancestor (a main → dev recovery merge has the same tree and is not shipped).
cands=$(git log --first-parent --reverse --format='%H%x09%T%x09%s' "$fork..$head_sha")
squashes=$(git log --first-parent --no-merges --format='%T %H' "$base")
kept=""
while IFS=$'\t' read -r sha tree subject; do
  [ -n "$sha" ] || continue
  shipped=""
  while read -r _ s; do
    git merge-base --is-ancestor "$s" "$sha" || { shipped=$s; break; }
  done < <(grep "^$tree " <<<"$squashes" || true)
  if [ -n "$shipped" ]; then kept=""; else kept+="$sha"$'\t'"$subject"$'\n'; fi
done <<<"$cands"
commits=${kept%$'\n'}
if [ -z "$commits" ]; then
  echo "${head}가 ${base}보다 앞서 있지 않다. 내보낼 변경이 없다." >&2
  exit 1
fi

# Harness paths, from the list the release itself carries. A head from before
# .github/harness-paths existed falls back to its CODEOWNERS (the same list back then).
list=.github/harness-paths
git cat-file -e "$head_sha:$list" 2>/dev/null || list=.github/CODEOWNERS
patterns=()
while read -r p _; do
  case "$p" in '' | '#'*) continue ;; esac
  patterns+=("$p")
done < <(git show "$head_sha:$list" 2>/dev/null || true)

# glob_re <glob>: an anchored regex where "*" and "?" stay inside one folder and
# only "**" crosses "/".
glob_re() {
  local g=$1 out="" c i=0
  while [ "$i" -lt "${#g}" ]; do
    c=${g:i:1}
    if [ "$c" = '*' ] && [ "${g:i+1:1}" = '*' ]; then out+='.*'; i=$((i + 2)); continue; fi
    case "$c" in
      '*') out+='[^/]*' ;;
      '?') out+='[^/]' ;;
      [][.^\$+\(\)\{\}\|\\]) out+="\\$c" ;;
      *) out+=$c ;;
    esac
    i=$((i + 1))
  done
  printf '^%s$' "$out"
}
# protected <path>: CODEOWNERS pattern forms used here — /dir/, /glob (from the root), **/name, name.
protected() {
  local f=$1 p re
  for p in ${patterns[@]+"${patterns[@]}"}; do
    case "$p" in
      '**/'*) re=$(glob_re "${p#\*\*/}"); [[ "${f##*/}" =~ $re ]] && return 0 ;;
      /*/) [[ "$f" == "${p#/}"* ]] && return 0 ;;
      /*) re=$(glob_re "${p#/}"); [[ "$f" =~ $re ]] && return 0 ;;
      *) re=$(glob_re "$p"); [[ "$f" =~ $re || "${f##*/}" =~ $re ]] && return 0 ;;
    esac
  done
  return 1
}
any_protected() { # reads paths on stdin, prints the protected ones
  local f
  while IFS= read -r f; do [ -n "$f" ] && protected "$f" && echo "$f"; done
  return 0
}
cell() { sed 's/|/\\|/g' <<<"$1"; }

rows="" loose="" closes="" n_pr=0 n_small=0 n_large=0
while IFS=$'\t' read -r sha subject; do
  num=$(sed -nE 's/.*\(#([0-9]+)\)$/\1/p; s/^Merge pull request #([0-9]+) .*/\1/p' <<<"$subject" | head -1)
  if [ -z "$num" ]; then
    loose+="- \`${sha:0:7}\` $(cell "$subject")"$'\n'
    continue
  fi
  title=$(sed -E 's/[[:space:]]*\(#[0-9]+\)$//' <<<"$subject")
  grade="? (PR 정보 못 읽음)"
  if info=$(gh pr view "$num" --json title,labels,body 2>/dev/null); then
    t=$(jq -r '.title // empty' <<<"$info" 2>/dev/null || true)
    [ -n "$t" ] && title=$t
    closes+=$(jq -r '.body // ""' <<<"$info" 2>/dev/null | tr -d '\r' | grep -m1 -E '^- 관련 이슈:' |
      grep -oiE '(close[sd]?|fix(es|ed)?|resolve[sd]?) #[0-9]+' | grep -oE '[0-9]+' || true)
    closes+=$'\n'
    grade=$(jq -r '[.labels[].name | select(startswith("size:")) | ltrimstr("size:")] | first // "?"' <<<"$info" 2>/dev/null || echo "?")
  else
    echo "경고: #$num 정보를 읽지 못했다(gh pr view). 등급과 그 PR의 Closes 이슈가 빠졌을 수 있다. 본문을 직접 확인한다" >&2
  fi
  harness=없음
  [ -n "$(git diff-tree -r -m --first-parent --no-commit-id --name-only "$sha" | any_protected)" ] && harness=있음
  rows+="| #$num | $(cell "$title") | $grade | $harness |"$'\n'
  n_pr=$((n_pr + 1))
  case "$grade" in small) n_small=$((n_small + 1)) ;; large) n_large=$((n_large + 1)) ;; esac
done <<<"$commits"

issue_line=$(grep -E '^[0-9]+$' <<<"$closes" | awk '!seen[$0]++ {printf "%sCloses #%s", (n++ ? ", " : ""), $0}')
harness_files=$(git diff --name-only "$base...$head_sha" | any_protected)

cat <<EOF
> **merge commit으로 머지한다**("Create a merge commit"). squash하지 않는다. squash하면 \`main\`과 \`dev\`의 기록이 갈라져 다음 릴리스에 이미 나간 변경이 다시 보인다. 실수로 squash했으면 \`main → dev\` 복구 PR을 연다(AGENTS.md 릴리스 절).

- 등급: 릴리스 (\`release\` 라벨이 \`size:*\`·\`stage:*\`를 대신한다)
- 관련 이슈: ${issue_line:-없음}
- 마일스톤: $milestone
- 플랜 링크: 없음

## 변경 요약

\`dev\`의 \`${head_sha:0:7}\`를 \`main\`에 내보낸다. PR ${n_pr}개(small ${n_small} · large ${n_large}).

| PR | 제목 | 등급 | 하네스 |
| --- | --- | --- | --- |
${rows}
EOF
if [ -n "$loose" ]; then
  printf 'PR 번호가 없는 커밋:\n\n%s\n' "$loose"
fi

echo "## 하네스 파일 변경"
echo
if [ -n "$harness_files" ]; then
  echo "있음. 머지 뒤 메인 체크아웃을 \`git pull --ff-only\`해야 훅·스킬·검사가 바뀐다(그 전까지는 옛 버전이 돈다)."
  echo
  while IFS= read -r f; do echo "- \`$f\`"; done <<<"$harness_files"
else
  echo "없음."
fi

cat <<EOF

## 확인할 곳

- 릴리스 PR Preview: 이 PR의 \`preview-url\` 봇 코멘트(\`pr-<번호>\`). 이 릴리스와 같은 코드다. 사용자가 폰·PC로 여기서 확인한다
- staging: $STAGING_URL (\`dev\` 최신. 이 릴리스 뒤에 들어온 변경이 섞여 있을 수 있다)

## 검증 결과

- [ ] 포함된 PR이 모두 \`dev\`에서 필수 체크를 통과하고 머지됐다
- [ ] 릴리스 head에 \`codex-reviewed\` 성공

## 리뷰 기록

| 단계 | 리뷰어 | 대상 SHA | 판정 |
| --- | --- | --- | --- |
| 코드 리뷰 | Codex | | |
EOF
