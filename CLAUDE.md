@AGENTS.md

# Claude Code 전용

## 역할별 서브에이전트

역할별 에이전트 정의(모델·도구)는 `.claude/agents/*.md`에 있다. 역할 설명은 `AGENTS.md`의 역할 표를 본다.

- 개발 서브에이전트를 병렬로 돌릴 때는 `isolation: worktree`로 실행한다. 개발 리드가 각 worktree 결과를 PR 브랜치로 모은다
- 순차 작업은 PR worktree 하나를 재사용한다

## neon 호출 (Gemini 모델, Antigravity CLI `agy`)

neon은 리뷰만 한다. **훅이 자동으로 부른다**(`scripts/hooks/neon-trigger.sh`, PostToolUse): `gh pr create`나 `git push` 직후, 그 브랜치 PR이 `stage:plan-review`이고 마지막 neon 리뷰(첫 리뷰는 PR base — 보통 `dev` — 에서 갈라진 지점) 이후 플랜 파일(`docs/plans/NNN-*.md`, tasks·qa 제외)이 바뀌었으면 백그라운드로 실행하고 끝나면 herdr 알림을 띄운다. 에이전트가 따로 부를 필요는 없다.

1. 실제 실행은 `scripts/neon-review.sh <PR 번호> docs/plans/NNN-*.md`가 한다(수동으로 다시 돌릴 때도 이것만 쓴다). 스크립트가 `agy -p`(읽기 전용, 도구 없이 플랜을 프롬프트로 받음)를 돌리고, 결과를 에이전트 세션의 gh 계정(`chillingdaisy-worker1`)으로 PR에 `neon review` 코멘트로 게시한다. 본문의 `@` 멘션은 무력화한다
2. 스크립트를 거치지 않고 `neon review` 코멘트를 직접 달면 훅이 막는다
3. 실패하면 스크립트가 `skipped(사유)` 코멘트를 남긴다. PR 본문 `리뷰 기록` 표에 대상 SHA와 판정(또는 skipped)을 적고 다음 단계로 진행한다
4. 아트/UX 크리틱은 플레이테스트 뒤에 `scripts/neon-art-critique.sh <PR 번호> <결과 폴더> [테스트한 SHA]`로 부른다(`playtest` 스킬 4단계). `agy`가 스크린샷 파일을 경로로 열어 보고, 결과는 `## neon art critique · <테스트한 SHA> · <결과 폴더 이름>` 코멘트로 올라간다. 이 머리줄은 훅이 막지 않으므로(훅 규칙을 늘리지 않는다) 직접 달지 말고 스크립트만 쓴다
5. 플랜 리뷰 3턴 뒤에도 neon 지적이 오면 플랜을 다시 고치지 않고 `tasks.md`로 넘긴다(`AGENTS.md` 워크플로우의 3턴 규칙)
6. small PR이 `src/scene/`·`src/ui/`·`src/index.css`를 바꿨으면 Preview 배포 뒤 `scripts/snapshot-critique.sh <PR 번호> [Preview URL] [SHA]`로 부른다(URL 생략 가능. 배포 봇의 `preview-url` 코멘트에서 URL과 배포 SHA를 읽고, 검증할 SHA(기본 PR head)와 앞 7자가 같을 때만 촬영한다. 다르면 20초 간격으로 최대 10분 기다리다 실패한다. URL을 주면 코멘트와 같아야 한다). 페르소나 없이 헤드리스 Chromium이 폰(390x844)·PC(1280x800) 스크린샷(첫 화면·고장 모듈 선택)을 찍어 `~/.local/share/outpost-playtests/pr-N-snap-<시각>/`에 두고 위 스크립트로 코멘트를 단다. 촬영하면서 캔버스 렌더(캔버스·WebGL 컨텍스트·페이지 오류·단색 화면)와 `?perf` 장면 드로우콜 상한을 확인하고, 하나라도 걸리면 코멘트 없이 실패한다(값은 결과 폴더 `run.json`). production URL은 거절한다. playwright는 레포 밖(`~/.cache/outpost-snapshot`)에 설치한다

## 역할별 스킬

- 기획: HUD·패널 UI를 다룰 때 `minimal-ui`
- 기획: `stage:playtest`에서 `playtest`
- 기획: PR 머지 후 `retro`
- 기획: 작업 착수 시 `start-task`
- QA: `/code-review medium`
- 마일스톤이 끝날 때와 회고 PR을 올릴 때마다 `doc-lint`로 문서 주장을 실상태와 대조한다

## PR 감시와 리뷰 반영

GitHub 코멘트는 로컬 훅이 감지할 수 없다. 그래서 PR을 열거나 ready로 바꾸면 기획 에이전트가 Monitor 도구로 `scripts/watch-pr.sh <PR 번호>`를 띄워 둔다(1분 간격, PR이 머지·종료되면 스스로 끝난다). 새 코멘트·리뷰와 head SHA의 CI 체크 실패(`failure`·`timed_out`, 체크 이름과 로그 링크)가 한 줄씩 알림으로 온다. Codex 판정 상태가 head에서 success가 되면 한 번 알린다(base `dev`는 `codex-reviewed-dev`, 릴리스 PR은 `codex-reviewed`).

- base `dev`의 small은 그 상태가 초록이면 사람 Approve 없이 자동 머지된다. 그래서 Codex 지적은 "막지 않음"으로 판단해도 무시하지 않는다. 반영해서 다시 리뷰받거나, 이슈로 넘기고 PR 코멘트에 근거를 남긴 뒤 사용자에게 Approve(탈출구)를 요청한다. 같은 head로 재리뷰를 요청해 통과시키려 하지 않는다
- Codex 인라인 지적을 반영(또는 이슈로 넘김)했으면 그 스레드에 에이전트 계정으로 답글(반영 커밋 또는 이슈 번호)을 달고 `gh api graphql`의 `resolveReviewThread`로 resolve한다. `codex-reviewed-dev`는 에이전트 답글이 없는 Codex 스레드가 하나라도 있으면 pending이다(#194). 답글은 게이트가 듣는 이벤트가 아니므로 그 뒤 `scripts/pr-check-rerun.sh <PR>`로 게이트를 다시 돌린다(#199)
- 사용자 Approve가 필요한 PR(large, `.github/`를 건드린 small, 릴리스)은 Codex가 끝나면 "Approve·머지 가능" 코멘트를 단다

- **AI 리뷰(`[codex]`, `[neon]`)는 바로 반영**한다. 반영 후 push하고, PR 본문 리뷰 기록 표를 갱신하고, 코드가 바뀌었으면 새 SHA로 `@codex review`를 다시 요청한다
- **사용자 코멘트(`[user]`)는 정리만** 한다(막는 문제·제안·질문). 반영은 사용자가 "리뷰 끝났어"라고 한 뒤에 한다
- 에이전트 글은 작성 계정(`chillingdaisy-worker1`)으로 구분된다. neon 리뷰는 본문 머리줄 `## neon review`로 구분한다
