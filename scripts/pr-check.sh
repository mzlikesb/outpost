#!/usr/bin/env bash
# PR metadata rules for the pr-check workflow.
# Usage: pr-check.sh <pr.json> <reviews.json> <dev-flow> [<release-compare-status>]
#   dev-flow: repo variable DEV_FLOW; only "on" turns on the dev/release rules (plan 010 C).
#   release-compare-status: GitHub compare status of dev...<head sha> ("behind"/"identical"
#   mean the head is in dev's history). Only read for base main under DEV_FLOW=on.
# Stage evidence (#162) is the one part that reads GitHub: from stage:playtest on, a non-draft
# PR's files, comments and compares come through `gh api` (GH_TOKEN from the workflow step).
# Evidence that cannot be read counts as missing (fail closed).
# Prints one error per line and exits 1 when any rule fails.
set -uo pipefail
pr=$(cat "$1") || exit 2
reviews=$(cat "$2") || exit 2
flow=${3:-}
compare=${4:-}
errors=()

base=$(jq -r '.base.ref' <<<"$pr")
ref=$(jq -r '.head.ref' <<<"$pr")
sha=$(jq -r '.head.sha | ascii_downcase' <<<"$pr")
has_label() { jq -e --arg n "$1" '[.labels[].name] | index($n) != null' <<<"$pr" >/dev/null; }
count_prefix() { jq --arg p "$1" '[.labels[].name | select(startswith($p))] | length' <<<"$pr"; }
auto_on=$(jq '.auto_merge != null' <<<"$pr")

check_issue_line() {
  local line value
  line=$(jq -r '.body // ""' <<<"$pr" | tr -d '\r' | grep -m1 -E '^- 관련 이슈:' || true)
  if [ -z "$line" ]; then
    errors+=("PR 본문에 '- 관련 이슈:' 줄이 없습니다.")
    return
  fi
  value="${line#- 관련 이슈:}"
  value="$(echo "$value" | sed -E 's/^[[:space:]]+//; s/[[:space:]]+$//')"
  if [ "$value" != "없음" ] && ! echo "$value" | grep -qE '(Closes|Refs|Fixes) #[0-9]+'; then
    errors+=("'관련 이슈' 값은 '없음' 이거나 'Closes #N' / 'Refs #N' / 'Fixes #N' 이어야 합니다. (현재: ${value:-빈 값})")
  fi
}
check_milestone() {
  if [ "$(jq '.milestone == null' <<<"$pr")" = "true" ]; then
    errors+=("마일스톤이 설정되어 있지 않습니다.")
  fi
}
check_size_stage() {
  local size_count stage_count
  size_count=$(count_prefix size:)
  stage_count=$(count_prefix stage:)
  [ "$size_count" -eq 1 ] || errors+=("size:* 라벨이 정확히 1개여야 합니다. (현재 ${size_count}개; size:small 또는 size:large)")
  [ "$stage_count" -eq 1 ] || errors+=("stage:* 라벨이 정확히 1개여야 합니다. (현재 ${stage_count}개)")
}
check_release_labels() { # release replaces size:* and stage:*
  has_label release || errors+=("릴리스 PR에는 release 라벨이 있어야 합니다.")
  [ "$(count_prefix size:)" -eq 0 ] || errors+=("release 라벨이 size:* 를 대신합니다. size:* 라벨을 떼세요.")
  [ "$(count_prefix stage:)" -eq 0 ] || errors+=("release 라벨이 stage:* 를 대신합니다. stage:* 라벨을 떼세요.")
}
no_auto() { # no_auto <who merges>
  if [ "$auto_on" = true ]; then
    errors+=("$1 auto-merge가 예약되어 있습니다. 사용자가 직접 머지합니다. 예약을 해제하세요(gh pr merge --disable-auto).")
  fi
}
user_approved_head() { # the user's latest decisive review on the head commit is APPROVED
  jq -e --arg sha "$sha" '
    [ .[] | select(.user.login == "mzlikesb" and ((.commit_id // "") | ascii_downcase) == $sha)
          | select(.state != "COMMENTED" and .state != "PENDING") ]
    | sort_by(.submitted_at // "") | last | .state == "APPROVED"' <<<"$reviews" >/dev/null
}
large() { has_label size:large; }
same_repo() { # head branch lives in this repository (a fork's `main` is not our main)
  jq -e '(.head.repo.full_name // "") != "" and .head.repo.full_name == .base.repo.full_name' <<<"$pr" >/dev/null
}

# --- Stage evidence (#162): the work a stage stands for left its comment on a commit the head
# still contains. Only the agent account's comments (and the deploy bot's Preview) count.
AGENT=chillingdaisy-worker1
DOC_FILE='startswith("docs/") or endswith(".md")'
SCREEN_FILE='test("^src/(scene|ui)/") or . == "src/index.css"'
since() { # since <sha in a comment>: head | docs (only docs changed since) | code | out
  local ev c
  ev=$(tr 'A-F' 'a-f' <<<"$1")
  [[ "$ev" =~ ^[0-9a-f]{7,40}$ ]] || { echo out; return; }
  [[ "$sha" == "$ev"* ]] && { echo head; return; }
  c=$(gh api "repos/$repo/compare/$ev...$sha" 2>/dev/null) || { echo out; return; }
  jq -r "if .status == \"identical\" then \"head\" elif .status != \"ahead\" then \"out\"
    elif (.files | length) >= 300 then \"code\"
    elif all(.files[]; [.filename, (.previous_filename // empty)] | all($DOC_FILE)) then \"docs\"
    else \"code\" end" <<<"$c" 2>/dev/null || echo out
}
latest() { # latest <kind>: "<sha>\t<qa verdict>" of the newest trusted comment of that kind
  # kinds: qa, play (playtest summary), defer ('## 플레이테스트 · <SHA> · 미룸(<사유>)'), art (any
  # neon art critique), run (a playtest's, not a snapshot's), preview (the deploy bot's).
  # The second field is "pass" for a QA pass or a deferral with a reason. Empty when none.
  jq -r --arg kind "$1" --arg agent "$AGENT" '
    def hexsha: gsub("`|\\s"; "") | select(test("^[0-9a-fA-F]{7,40}$"));
    [ .[] | {login: .user.login, body: ((.body // "") | gsub("\r"; ""))}
      | ((.body | split("\n")[0]) // "" | split(" · ")) as $f
      | if $kind == "preview" then
          select(.login == "github-actions[bot]" and (.body | startswith("<!-- preview-url -->")))
          | [ ((.body | capture("대상 커밋: *`(?<s>[0-9a-fA-F]+)`").s) // "-"), "" ]
        else select(.login == $agent)
          | if $kind == "qa" then select(.body | startswith("## QA ·"))
              | [ ([$f[1:][] | hexsha] | last // "-"), (if (.body | test("판정: *통과")) then "pass" else "fail" end) ]
            elif $kind == "play" or $kind == "defer" then select(.body | startswith("## 플레이테스트"))
              | ($f[2:] | join(" · ") | gsub("`"; "")) as $tag
              | select(($tag | startswith("미룸")) == ($kind == "defer"))
              | [ ([$f[1:][] | hexsha] | first // "-"),
                  (if ($tag | test("^미룸\\((?<r>.*\\S.*)\\)\\s*$")) then "pass" else "fail" end) ]
            else select((.body | startswith("## neon art critique ·"))
                and ($kind == "art" or (($f[2] // "") | contains("-snap-") | not)))
              | [ (($f[1] // "") | hexsha // "-"), "" ]
            end
        end
      | @tsv ] | last // empty' <<<"$comments"
}
need() { # need <what> <how to leave it> <kind> <accepted since-values>
  local row ev verdict where
  row=$(latest "$3")
  if [ -z "$row" ]; then
    errors+=("증거 없음: $1. $2"); return
  fi
  ev=${row%%$'\t'*}; verdict=${row#*$'\t'}
  where=$(since "$ev")
  case " $4 " in
    *" $where "*) ;;
    *) case "$where" in
         code) errors+=("증거가 낡음: $1(${ev:0:7}) 뒤에 코드가 바뀌었습니다(head ${sha:0:7}). $2") ;;
         *) errors+=("증거가 head에 없음: $1(${ev:0:7})의 커밋이 head ${sha:0:7}의 기록에 없습니다(강제 push 등). $2") ;;
       esac
       return ;;
  esac
  if [ "$3" = qa ] && [ "$verdict" != pass ]; then
    errors+=("QA 반려: 마지막 QA 코멘트(${ev:0:7})의 판정이 통과가 아닙니다. 고친 뒤 QA가 다시 확인하고 $2")
  fi
  if [ "$3" = defer ] && [ "$verdict" != pass ]; then
    errors+=("미룸 사유 없음: 플레이테스트 미룸 표식(${ev:0:7})에 사유가 비어 있습니다. $2")
  fi
}
check_stage_evidence() {
  local stage files code screen
  [ "$(count_prefix stage:)" -eq 1 ] || return 0
  [ "$(jq '.draft == true' <<<"$pr")" = false ] || return 0 # comparison drafts never merge
  stage=$(jq -r '[.labels[].name | select(startswith("stage:"))][0]' <<<"$pr")
  case "$stage" in stage:playtest | stage:code-review) ;; *) return 0 ;; esac
  repo=$(jq -r '.base.repo.full_name' <<<"$pr"); num=$(jq -r '.number' <<<"$pr")
  if ! files=$(gh api --paginate "repos/$repo/pulls/$num/files?per_page=100" 2>/dev/null | jq -cs 'add // []') ||
    ! comments=$(gh api --paginate "repos/$repo/issues/$num/comments?per_page=100" 2>/dev/null | jq -cs 'add // []'); then
    errors+=("단계 증거(PR 파일·코멘트)를 읽지 못했습니다(gh api 실패). 워크플로를 다시 실행하세요.")
    return
  fi
  code=$(jq "any(.[]; [.filename, (.previous_filename // empty)] | any(($DOC_FILE) | not))" <<<"$files")
  screen=$(jq "any(.[]; [.filename, (.previous_filename // empty)] | any(($SCREEN_FILE) and (($DOC_FILE) | not)))" <<<"$files")
  local preview_how="Preview 배포(deploy 워크플로)가 head에 끝나면 배포 봇이 preview-url 코멘트를 갱신합니다. 그 뒤 Approve하면 다시 판정합니다."
  if large; then
    [ "$code" = true ] || return 0
    need "QA 통과 코멘트" "'## QA · <이름> · <SHA>' + '판정: 통과' 코멘트를 에이전트 계정으로 남기세요." qa "head docs code"
    [ "$stage" = stage:code-review ] && [ "$screen" = true ] || return 0
    local before=${#errors[@]}
    need "플레이테스트 요약 코멘트" "Preview에서 playtest 스킬로 돌리고 '## 플레이테스트 · <SHA>' 요약 코멘트를 남기세요." play "head docs code"
    need "플레이테스트 neon 아트 크리틱" "scripts/neon-art-critique.sh <PR> <결과 폴더>로 남기세요." run "head docs code"
    if [ "${#errors[@]}" -gt "$before" ] && [ -n "$(latest defer)" ]; then
      # A deferral stands in for both, judged on its own (#162 decision 12/9).
      if [ "$before" -eq 0 ]; then errors=(); else errors=("${errors[@]:0:$before}"); fi
      need "head의 플레이테스트 미룸 표식" "플레이 가능한 기능이 없어 미룬다면 '## 플레이테스트 · <SHA> · 미룸(<사유>)'를 에이전트 계정으로 남기세요(그 뒤 바뀐 것이 문서뿐이면 앞 SHA도 됩니다)." defer "head docs"
    fi
    need "head의 Preview(preview-url 코멘트)" "$preview_how" preview "head docs"
  elif [ "$stage" = stage:code-review ] && [ "$screen" = true ]; then
    need "head의 스냅샷 크리틱" "화면(src/scene·src/ui·src/index.css)을 바꾼 small PR은 Preview 배포 뒤 scripts/snapshot-critique.sh <PR>로 남기세요(그 뒤 바뀐 것이 문서뿐이면 앞 SHA도 됩니다)." art "head docs"
    need "head의 Preview(preview-url 코멘트)" "$preview_how" preview "head docs"
  fi
}

if [ "$flow" = on ] && [ "$base" = main ]; then
  # Only snapshots cut from dev go to main (plan 010 C).
  case "$ref" in
    release/*)
      case "$compare" in
        behind | identical) ;;
        *) errors+=("릴리스 head가 dev의 기록에 없습니다(dev...head: ${compare:-알 수 없음}). dev에서 release/* 를 다시 자르세요.") ;;
      esac ;;
    *) errors+=("main으로는 release/* 브랜치만 갑니다(현재 head: $ref). 작업 PR은 base를 dev로 여세요.") ;;
  esac
  check_release_labels
  check_milestone
  check_issue_line
  no_auto "릴리스 PR에"
elif [ "$flow" = on ] && [ "$base" = dev ] && [ "$ref" = main ] && has_label release && same_repo; then
  # Recovery after an accidental squash release: main merged back into dev (tasks R1c).
  check_release_labels
  check_milestone
  check_issue_line
  no_auto "main → dev 복구 PR에"
else
  check_issue_line
  check_size_stage
  check_milestone
  if large; then no_auto "size:large PR에"; fi
  if [ "$flow" = on ] && [ "$base" = dev ] && large && ! user_approved_head; then
    errors+=("dev로 가는 size:large PR은 head ${sha:0:7}에 사용자(mzlikesb) Approve가 있어야 합니다.")
  fi
  check_stage_evidence
fi

if [ "${#errors[@]}" -gt 0 ]; then
  printf '%s\n' "${errors[@]}"
  exit 1
fi
echo "pr-check passed"
