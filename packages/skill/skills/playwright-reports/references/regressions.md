<!-- cspell:words pwrs unclustered quarantineable -->

# Regressions

Read this file when `test brief` has a non-null `regression`, when a cluster or report carries regression context, or when the user asks what broke recently, what recovered, or whether a failure is a regression or a chronic flake.

A **regression** is a tracked green → red state transition for one test - different from a chronic flake. The server records it on the failing run, closes it on the next passing run, and attributes the breakage to the commit that landed in between (when git metadata is available).

## When to reach for it

| Question | Command |
|---|---|
| "Did this deploy break anything?" | `pwrs-cli regression list --active --sort recent` |
| "What's been broken longest?" | `pwrs-cli regression list --active --sort oldest` |
| "What recovered this week?" | `pwrs-cli regression list --resolved --from <date>` |
| "Is *this* test a regression or chronic flake?" | `pwrs-cli test brief <testId>` → read `regression` field |
| "Did one commit break multiple tests?" | `pwrs-cli cluster brief <id>` → read `regressionContext.sharedRegressionCommit` |
| "What's the regression load right now?" | `pwrs-cli stats` → `regressions: { active, newInWindow, resolvedInWindow, medianMttrDays }` |

`--active` (still failing) and `--resolved` (closed) are mutually exclusive; omit both to see everything. Sort defaults to `impact` = `failureCount × daysOpen`.

## Cross-command surfacing

The same regression signal threads through every brief - you usually don't need a separate `regression list` call:

- `test brief.regression` - `null` when the test isn't currently regressed. When set: `{ regressedAtCommit, lastGreenCommit, daysOpen, failureCount, flakyCount, regressedAtReportId, lastGreenReportId }`. The commit pair is your bisect window.
- `cluster brief.regressionContext` - `null` when no cluster member is regressed. When set: `{ membersInRegression, totalMembers, sharedRegressionCommit, earliestRegression }`. `sharedRegressionCommit` is set when ≥80% of members regressed at the same commit → that's a deploy-induced cluster, fix once at the commit, not per-test.
- `report brief.regressions` - `null` when this report neither opened nor resolved any regressions. When set: `{ newHere, resolvedHere }`. Lets you ask "did this CI run introduce/fix breakage?" without diffing against the previous run.
- `report compare.summary.regressionsOpenedBetween` / `regressionsResolvedBetween` - drop-in deploy-window counts.
- `stats.regressions` - project-wide rollup, scoped to the `--from` / `--to` window.

## Filtering the test roster by regression state

| Want | Flag |
|---|---|
| Only currently-regressed tests | `test search --regressed-only` |
| Tests that opened a regression in window | `test search --regressed-since <date>` |
| Tests whose regression resolved in window | `test search --resolved-since <date>` (Note: only resolution date is filterable; combine with `--from`/`--to` for run-window scoping.) |
| Sort by oldest open regression | `test search --sort regression-age` |

Combine with `--tier`, `--project`, `--failure-category` like any other test filter.

## Decision rule (use this when interpreting `test brief`)

If `regression` is non-null, the test is in an active green→red state - frame the analysis as **"what landed between `lastGreenCommit` and `regressedAtCommit`"**, not as "this test has been flaky." If `regression` is null but `signals.signatureOccurrenceCount > 1`, you're looking at a *recurring* signature on a test that never had a regression event - likely a chronic flake or a never-was-green test. Different fix.

Excluded automatically from `regression list --active`, the `Active` widget tile, and `test search --regressed-only`: quarantined tests and tests whose latest outcome is `skipped`. If you need those, drop the `--active` filter and check `isActive` per row.

## Investigating an active regression

1. **Check existing work.** `test brief.llmAnalysis` → hypothesis to verify. `feedback` set → trust the team note.
2. **Pull evidence.** `pwrs-cli test failure-context <testId> --report-id <regression.regressedAtReportId>` - returns errorMessage, stackTrace, testSourceFrame, pageSnapshot, consoleEvents, networkEvents, gitCommit, gitDiff, ciBuild, environment, actionLog.
3. **Classify.** `appFrame` in test tree → **test bug**. `appFrame` in app tree → **app bug**. No `appFrame` / framework-only → **infra**. HTTP errors in networkEvents → **app bug** at API layer.
4. **Determine repo for `regressedAtCommit`.** Check `evidence.gitDiff` (test files → test repo, app files → app repo, both → monorepo), `gitCommit.branch`, `runContext.appCommit`/`deployedSha`, `ciBuild.buildHref`. If ambiguous, ask the user - don't guess.
5. **Bisect.** `git log --oneline <lastGreen>..<regressed>` + `git diff <lastGreen>..<regressed> -- <suspect-file>` in the correct repo. If the suspect file isn't in the available repo, say so explicitly.
6. **Cross-check.** `cluster.regressionContext.sharedRegressionCommit` → that commit broke ≥80% of the cluster. `signatureFirstSeen` recent → narrow bisect. Same failure cross-project → likely infra. `flakyTier=critical` + regression → don't declare fixed on one green.
7. **Caveats to flag.** Force-push → SHAs unreachable. Squash merge → diff the PR branch. No git context → fall back to CI timestamps. `lastGreenCommit=null` → verify via `test history`. `flaky` outcome doesn't open/close regressions; confirm recovery with two consecutive greens.
8. **Write up.** Reference: (a) commit SHA, (b) file:line changed, (c) file:line caught by test, (d) propagation path. Name what's missing.
