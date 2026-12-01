# Picks the next failed `pr-check` run to re-run once a run on the same head passed (#135).
# Branch protection counts every `pr-check` check run on the head, and each event (label,
# body edit, review) leaves its own run. Runs that failed before the user's Approve keep
# the PR blocked after a later run passes; re-running them re-reads the current PR.
# Input:  {"runs": [...workflow runs of pr-check.yml], "head": "<sha>", "branch": "<head ref>",
#          "repo": "<owner/name>", "current": <this run's id>}
# Output: the id of the oldest such run, or nothing.
# One run per round: re-runs share the per-PR concurrency group, where a newer pending run
# cancels an older one. The re-run, once it passes, picks the next one (a chain).
# Loop guard: only runs on attempt 1 or 2 qualify, so automation re-runs a run at most twice;
# a re-run that fails again ends the chain (only a passing run starts a round).
# `cancelled` is left alone: the queue cancels runs routinely and they do not block a merge.
. as $in
| ($in.head | ascii_downcase) as $head
| [ $in.runs[]?
    | select(.id != $in.current)
    | select(.status == "completed" and (.conclusion == "failure" or .conclusion == "timed_out"))
    | select(.event == "pull_request" or .event == "pull_request_review")
    | select(((.head_sha // "") | ascii_downcase) == $head)
    | select(.head_branch == $in.branch and .head_repository.full_name == $in.repo)
    | select((.run_attempt // 1) < 3) ]
| sort_by(.created_at, .id)
| first
| .id // empty
