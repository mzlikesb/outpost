#!/usr/bin/env bash
# Trigger facts plan 010 relies on, read from the workflow files (grep, no YAML parser):
# PR triggers have no branch filter (so PRs into dev and release/* run every check), ci also
# runs on dev pushes, the preview cleanup only ever deletes pr-<N>, dev pushes go to the fixed
# staging Preview and main pushes to production.
set -uo pipefail
cd "$(dirname "$0")/../.github/workflows"
fail=0
ok() { echo "ok   $1"; }
bad() { echo "FAIL $1"; fail=1; }
on_block() { awk '/^on:/{f=1; next} f && /^[^[:space:]#]/{exit} f' "$1"; }
# pr_block <file> <event>: the lines under one trigger inside on:
pr_block() { on_block "$1" | awk -v e="  $2:" 'index($0, e) == 1 {f=1; next} f && /^  [^ ]/{exit} f'; }

for wf in ci.yml pr-check.yml codex-gate.yml deploy.yml; do
  on_block "$wf" | grep -qE '^  pull_request:' || { bad "$wf has no pull_request trigger"; continue; }
  if pr_block "$wf" pull_request | grep -qE '^\s+branches(-ignore)?:'; then bad "$wf pull_request is limited to branches"
  else ok "$wf pull_request runs for every base"; fi
done
for wf in pr-check.yml codex-gate.yml; do
  if pr_block "$wf" pull_request_review | grep -q dismissed && pr_block "$wf" pull_request_review | grep -q submitted
  then ok "$wf re-runs on review submitted and dismissed"; else bad "$wf misses pull_request_review submitted/dismissed"; fi
done
if pr_block codex-gate.yml pull_request | grep -qE 'types:.*\bedited\b'; then ok "codex-gate re-judges when the PR is edited (base change)"
else bad "codex-gate pull_request types miss edited"; fi
if pr_block pr-check.yml pull_request | grep -qE '^\s+- edited$'; then ok "pr-check re-runs when the PR is edited"; else bad "pr-check misses edited"; fi
if awk '/^jobs:/{f=1} f' ci.yml | grep -qE '^  actionlint:'; then ok "actionlint is a ci.yml job (same PR triggers)"; else bad "actionlint is not a ci.yml job"; fi
# The judges come from the default branch, not the PR.
for wf in codex-gate.yml pr-check.yml; do
  if awk '/uses: actions\/checkout/{n=NR} n && NR<=n+2' "$wf" | grep -qF 'ref: ${{ github.event.repository.default_branch }}'
  then ok "$wf checks out its judge from the default branch"; else bad "$wf does not check out the default branch"; fi
done
if grep -qF "context=\"\$(jq -r '.context // \"codex-reviewed\"' <<<\"\$verdict\")\"" codex-gate.yml && ! grep -qE 'context=codex-reviewed( |$)' codex-gate.yml
then ok "codex-gate posts the verdict's context (codex-reviewed-dev for base dev)"; else bad "codex-gate does not post the verdict's context"; fi
if pr_block ci.yml push | grep -qE 'branches: \[main, dev\]'; then ok "ci runs on main and dev pushes"; else bad "ci push branches are not [main, dev]"; fi
if pr_block deploy.yml push | grep -qE 'branches: \[main, dev\]'; then ok "deploy runs on main and dev pushes"; else bad "deploy push branches are not [main, dev]"; fi
job() { awk -v j="  $1:" '$0 == j {f=1; next} f && /^  [^ ]/{exit} f' deploy.yml; }
job_if() { job "$1" | grep -m1 -E '^    if:' | sed -E 's/^    if:[[:space:]]*//'; }
# production: main pushes only. staging: dev pushes only, into the fixed Preview "dev" (plan 010 D).
if [ "$(job_if production)" = "github.event_name == 'push' && github.ref == 'refs/heads/main'" ]
then ok "production deploys only on main pushes"; else bad "production if: $(job_if production)"; fi
if [ "$(job_if staging)" = "github.event_name == 'push' && github.ref == 'refs/heads/dev'" ]
then ok "staging deploys only on dev pushes"; else bad "staging if: $(job_if staging)"; fi
staging=$(job staging)
if grep -qE '^\s+PREVIEW_NAME: dev$' <<<"$staging" && grep -q 'wrangler preview --name "$PREVIEW_NAME"' <<<"$staging" &&
  ! grep -qE 'wrangler (deploy|versions)' <<<"$staging"
then ok "staging uploads the Preview named dev (same as PR Previews, never production)"; else bad "staging is not wrangler preview --name dev"; fi
# Cloudflare secrets reach only steps that run wrangler (AGENTS.md 배포·롤백).
leaks=$(awk '
  /^  [a-z][a-z-]*:$/ {jobname=$1}
  /^      - / {if (step ~ /CLOUDFLARE_/ && step !~ /wrangler/) print jobname " " substr(step, 1, 60); step=""}
  {step = step $0 "\n"}
  END {if (step ~ /CLOUDFLARE_/ && step !~ /wrangler/) print jobname " " substr(step, 1, 60)}' deploy.yml)
if [ -z "$leaks" ] && grep -q CLOUDFLARE_API_TOKEN <<<"$staging"
then ok "Cloudflare token only in wrangler steps (staging included)"; else bad "Cloudflare token outside a wrangler step: $leaks"; fi
cleanup=$(awk '/^  cleanup:/{f=1; next} f && /^  [^ ]/{exit} f' deploy.yml)
names=$(grep -E '^\s+PREVIEW_NAME:' <<<"$cleanup" | sed -E 's/^[[:space:]]+//' | sort -u)
if [ "$names" = 'PREVIEW_NAME: pr-${{ github.event.pull_request.number }}' ] && grep -q 'preview delete --name "$PREVIEW_NAME"' <<<"$cleanup"
then ok "preview cleanup only deletes pr-<N> (never dev)"; else bad "cleanup PREVIEW_NAME: $names"; fi
if grep -q 'DEV_FLOW: ${{ vars.DEV_FLOW }}' pr-check.yml; then ok "pr-check reads vars.DEV_FLOW"; else bad "pr-check does not read vars.DEV_FLOW"; fi
# No bootstrap fallback: without the default branch's judge, pr-check fails (fail closed).
if ! grep -qF 'github.event.pull_request.head.sha' pr-check.yml && [ "$(grep -c 'uses: actions/checkout' pr-check.yml)" = 1 ] &&
  awk "/hashFiles\('judge\/scripts\/pr-check.sh'\) == ''/{f=1} f && /exit 1/{print; exit}" pr-check.yml | grep -q 'exit 1'
then ok "pr-check fails when the default branch has no judge (no PR-copy fallback)"; else bad "pr-check still falls back to the PR's judge"; fi
# #135: a passing pr-check re-runs the head's failed pr-check runs. Only the rerun job may
# write to Actions, only for same-repo PRs, and the selector is the default branch's.
pjob() { awk -v j="  $1:" '/^jobs:/{in_jobs=1; next} in_jobs && $0 == j {f=1; next} f && /^  [^ ]/{exit} f' pr-check.yml; }
perms() { awk '/^ *permissions:/{f=1; next} f && /^ *[a-z-]+: [a-z]+$/{print; next} f{exit}'; }
top_perms=$(awk '/^permissions:/{f=1; next} f && /^[^[:space:]]/{exit} f' pr-check.yml)
rerun=$(pjob rerun-failed)
if [ -n "$rerun" ] && ! grep -q 'actions: write' <<<"$top_perms" && ! grep -q 'actions: write' <<<"$(pjob pr-check)"
then ok "pr-check judge has no Actions write permission"; else bad "Actions write reaches the judge (or no rerun-failed job)"; fi
if [ "$(perms <<<"$rerun" | sed -E 's/^ +//')" = 'actions: write' ]
then ok "rerun-failed job holds only actions: write"; else bad "rerun-failed permissions: $(perms <<<"$rerun" | tr '\n' ' ')"; fi
if grep -qE '^    needs: pr-check$' <<<"$rerun" &&
  grep -E '^    if:' <<<"$rerun" | grep -qF 'github.event.pull_request.head.repo.full_name == github.repository'
then ok "rerun-failed runs after the judge passed, same-repo PRs only"; else bad "rerun-failed is not gated on the judge and same-repo"; fi
if [ -n "$rerun" ] && ! grep -q 'uses: actions/checkout' <<<"$rerun" && ! grep -qE '\$\{\{ *needs\.' <<<"$(awk '/^ +run: \|/{f=1; next} f' <<<"$rerun")"
then ok "rerun-failed checks out nothing and reads the run id through env"; else bad "rerun-failed checks out code or interpolates into its script"; fi
if grep -qxE ' +scripts/pr-check-rerun\.jq' pr-check.yml && grep -qF 'jq -r -f judge/scripts/pr-check-rerun.jq' pr-check.yml &&
  [ "$(grep -cF 'pr-check-rerun.jq' pr-check.yml)" = 3 ]
then ok "rerun selector comes from the default branch checkout (judge/)"; else bad "rerun selector is not the default branch's"; fi
exit "$fail"
