---
name: playwright-reports
description: Pull Playwright Reports Server context - failing tests, flakiness, run history, failure clusters, and LLM-written analyses. Trigger on mentions of a failing test, flaky run, `.spec.ts` file under suspicion, a CI reportId, "what failed in the last run", "why is X failing", or aggregate questions like "what's flaky this week" / "compare last two reports".
allowed-tools: Bash(pwrs-cli test:*), Bash(pwrs-cli report:*), Bash(pwrs-cli cluster:*), Bash(pwrs-cli project:*), Bash(pwrs-cli tag:*), Bash(pwrs-cli category:*), Bash(pwrs-cli stats:*), Bash(pwrs-cli ping:*), Bash(pwrs-cli attachment:*), Bash(pwrs-cli regression:*), Bash(pwrs-cli help:*), Bash(pwrs-cli --help), Bash(pwrs-cli --version)
metadata:
  author: shelex
  tags:
    - playwright
    - testing
    - flakiness
    - failure-analysis
---

<!-- cspell:words pwrs unclustered quarantineable -->

# Playwright Reports

Access to the Playwright Reports Server. Every command returns JSON; error messages, LLM analyses, and cluster members pass through verbatim.

**Use this skill when** the user asks why a test is failing, what's flaky, what changed between runs, or any aggregate question over a time window.

**Skip this skill for** writing new tests, modifying `playwright.config.ts`, running tests locally, or any task that doesn't touch historical run data.

The CLI is read-only. Write commands (`analysis-submit`, `summary-submit`, `feedback`) live in `authoring.md` and are loaded only when the user explicitly asks to author or dissent.

## Purpose

This skill pulls Playwright Reports Server context - failing tests, flakiness, run history, failure clusters, and LLM-written analyses - so historical run data can be read through `pwrs-cli`. Use it when the user asks why a test is failing, what's flaky, what changed between runs, or any aggregate question over a time window.

## Prerequisites

One-time setup (server URL, API token, default project) is documented in `setup.md`. Load that file only if the user asks about configuring `pwrs-cli`. The model should not need setup during normal invocations.

- `pwrs-cli` must be installed and on `PATH`.
- The CLI needs a configured server URL, and an API token when the server requires auth. Saved config lives in `~/.config/pwrs-cli/config.json`. `PWRS_SERVER_URL` and `PWRS_API_TOKEN` override the saved config.
- `PWRS_PROJECT` can default `--project`. Explicit `--project` still wins. Check whether it is set via `pwrs-cli config get`.
- `pwrs-cli ping` returns `{ ok, server, tokenConfigured, latencyMs, … }` and is the sanity check for server, token, and latency.

## Limitations

- Skip this skill for writing new tests, modifying `playwright.config.ts`, running tests locally, or any task that doesn't touch historical run data.
- The CLI is read-only. Write commands live in `authoring.md` and are loaded only when the user explicitly asks to author or dissent. Never overwrite a persisted analysis without that explicit ask.
- Do not assume project names. Projects are named by the reporter config; start from `project list` output.
- Time-windowed commands take `--from` / `--to` as ISO dates. There is no `--since` flag.
- `report compare` and `report brief` take UUID `reportId`s, not `#479`-style displayNumbers. Use `report resolve` to convert. `compare` also accepts `latest` / `prev`.
- Full `report brief --with-failures` on a 50-failure report is about 100 KB. Use it sparingly.
- `pwrs-cli attachment` is HEAD-by-default and returns URL, status, content type, and bytes. Fetch the body only when the agent must read it.

## Commands

Read `references/quick-reference.md` when you need the command for a goal, a list default, or a return shape. Run the workflows below for the commands themselves.

## Project identification

Most commands accept `--project` to scope data. If the user's query doesn't name a project, **identify the project first** - don't guess or omit it silently.

```bash
pwrs-cli project list    # → { "projects": ["head:main", "staging:main", "e2e:local:sh"] }
```

`project list` returns all known project names - use exact string values from this list in `--project`. Projects are named by the reporter config, not by you.

**When to pass `--project`:**
- **User names a project** ("how's staging?") → use the matching string from `project list` (e.g. `staging:main`).
- **User doesn't name a project and only one project exists** → use it implicitly, don't ask.
- **User doesn't name a project and multiple projects exist** → ask which project they mean, or if the question is aggregate ("overall health"), omit `--project` to get cross-project results. Commands without `--project` return data across all projects.
- **`PWRS_PROJECT` env var is set** → it serves as the default; explicit `--project` still wins. You can check if it's set via `pwrs-cli config get`.

**Cross-project (`--project` omitted or `all`):**
- `test find` / `test search` return results from all projects - the `project` field on each row tells you which project it belongs to.
- `project summary` without `--project` produces a cross-project digest. Per-project summaries are more specific; prefer them when the user asks about one area.
- `report list` / `stats` / `cluster list` aggregate across projects when `--project` is omitted.

**Don't assume project names.** Project names vary by server (e.g. `chromium`, `staging:main`, `head:main`, `nightly`). Always start from `project list` output.

## Worked examples

**User: "Why is the checkout test failing?"**
```bash
pwrs-cli project list                   # → identify available projects first
pwrs-cli test find "checkout"           # → matches[]; each row has a `project` field
# If matches span multiple projects, ask the user which one, or pick the project they're working in.
pwrs-cli test brief <testId>            # → signals + latestFailure + llmAnalysis + cluster
```
If `cluster` is non-null, fix at `cluster.anchor`, not the test. If `llmAnalysis: null`, fall back to `pwrs-cli test failure-context <testId> --report-id <reportId>` and reason from the `evidence` envelope yourself.

**User: "How did staging do yesterday?"**
```bash
pwrs-cli project list                   # → confirm exact project name (e.g. "staging:main")
pwrs-cli report list --project "staging:main" --from 2026-06-08 --to 2026-06-08
# → reports[0].reportId
pwrs-cli report brief <reportId>        # compact: 5 KB even on a 50-failure report
pwrs-cli report summary <reportId>      # → verdict ('isolated' | 'clustered' | 'widespread' | 'systemic')
```
Read `summary.llmSummaryStructured.verdict` first - `widespread`/`systemic` means the run is broken at a layer above any single test (infra, fixtures, deploy); don't drill into individual tests in that case.

## Workflows

### Discovery (no ID yet)

```bash
pwrs-cli project list                                       # what projects are tracked
pwrs-cli tag list [--project p]                             # what tags exist (pairs with report list --tags)
pwrs-cli category list                                      # valid --failure-category values

pwrs-cli report list [--project p] [--from --to] \
    [--pass-rate failing|below-threshold|passing|all] \
    [--search text] [--tags a,b]                            # reports in a window

pwrs-cli test search [--project p] [--tier flaky|critical|stable] \
    [--status quarantined|not-quarantined] \
    [--failure-category c] [--sort slowest] \
    [--from --to] [--search text]                           # tests matching open-ended filters

pwrs-cli stats [--project p] [--from --to] [--failed-only]  # numeric digest
pwrs-cli project summary [--project p]                      # LLM-written digest + verdict

pwrs-cli cluster list [--project p] [--from --to] \
    [--include-resolved]                                    # failure clusters (active only by default)
```

### Drill-down (you have an ID)

```bash
# Test:
pwrs-cli test brief <testId>                                # everything we know about this test
pwrs-cli test history <testId> [--limit N]                  # per-run history + signatureGroups
pwrs-cli test analysis <testId>                             # full LLM markdown (use when brief.llmAnalysis lost a section)

# Test + report:
pwrs-cli test failure-context <testId> --report-id <r>      # fresh prompt + typed evidence envelope (no LLM call)
pwrs-cli test analysis-prompt <testId> --report-id <r>      # verbatim prompt + response from the last completed task

# Report:
pwrs-cli report brief <reportId>                            # compact: stats + clusterSummary + sample failures
pwrs-cli report brief <reportId> --with-failures            # full brief per failed test (~100 KB on a 50-failure report)
pwrs-cli report summary <reportId>                          # persisted LLM summary + verdict
pwrs-cli report compare <reportIdA> <reportIdB>             # diff buckets (accepts `latest` / `prev` keywords)

# Cluster:
pwrs-cli cluster brief <clusterId>                          # full member roster + per-member brief
```

`--project` is optional for `test brief` / `test history` / `test analysis*` - the server resolves the canonical `(fileId, project)` lane from the test's most recent run. Pass it only when auto-resolution picks the wrong lane (e.g. an obsolete project sharing a testId).

### From a file path or stack frame

```bash
pwrs-cli test from-file tests/checkout.spec.ts              # all tests in that file
pwrs-cli test from-file tests/checkout.spec.ts:200          # sorted by proximity to line 200
```

### `failure-context` evidence envelope

`test failure-context` returns `{ markdown, segments, evidence, attachments, heuristicCategory, meta }`. The `evidence` envelope is the typed shape the LLM queue uses:

`errorMessage`, `stackTrace`, `testSourceFrame` (codeframe), `stepTree`, `pageSnapshot` (ARIA), `stdout`, `stderr`, `testMeta`, `gitCommit`, `ciBuild`, `gitDiff`, `environment`, `consoleEvents`, `networkEvents`, `actionLog`.

Use this when you want to reason from raw signals (faster + cheaper than the LLM-mediated path) or when no analysis exists yet.

## Interpreting signals

Decision rules - apply top-to-bottom. Field shapes live in the workflow section above.

1. **`feedback` present** → trust the team's note, override everything else.
2. **`signals.quarantined: true`** → skip; the team already marked it broken.
3. **Report-level verdict first.** Before assuming it's *your* test, read `report summary <reportId>` → `summary.llmSummaryStructured.verdict`. `widespread`/`systemic` means fix the run (infra, fixtures, deploy), not the test. For multi-day patterns, escalate to `project summary` → `summary.structured.verdict`.
4. **`regression` present** → a tracked green→red transition. `regression.regressedAtCommit` + `regression.lastGreenCommit` define the suspect range; frame the fix around what landed there, not chronic flake. On `cluster brief`, `regressionContext.sharedRegressionCommit` (when set) means ≥80% of the cluster regressed at one commit.
5. **`cluster` present** → fix at `cluster.anchor`, not the test. Every member likely resolves together.
6. **`signals.flakyTier`** → `critical` urgent, `flaky` investigate, `stable` ignore.
7. **`signals.signatureOccurrenceCount > 1` with a stable `signature`** → recurring failure. Counts prior runs of the same `latestFailure.signature`, not total. Distinct from `regression`: a signature can recur without a green→red transition.
8. **`signals.signatureFirstSeen`** → likely correlate with deploys / PRs.
9. **`llmAnalysis.rootCause` present** → start from this hypothesis. Use `test analysis` for the unmodified markdown, `test analysis-prompt` to inspect what the model saw.
10. **`llmAnalysis: null` with a failing run** → analysis hasn't been generated. Pull `test failure-context` and reason from `evidence` yourself rather than waiting.

When `cluster` is present, or you need verdict field names, read `references/clusters.md` before choosing a fix target. When `regression` is present, or the user asks what broke recently, read `references/regressions.md` and follow its investigation steps. Before interpreting scores, categories, attachments, pagination, or command errors, read `references/gotchas.md`.

## Date filters

All time-windowed commands take `--from` / `--to` as ISO dates (`YYYY-MM-DD` or full ISO timestamp). For relative ranges, compute the dates yourself - **there is no `--since` flag**.

## Sanity check

```bash
pwrs-cli ping
```
Returns `{ ok, server, tokenConfigured, latencyMs, … }`. Use this when a command unexpectedly fails to distinguish config issues from real query failures.

## Troubleshooting

Failed calls emit `{"success": false, "error": "…", "kind": "http|config|unknown", …}` on stderr and exit non-zero. Parse both stdout and stderr.

| Error | Cause | Solution |
|---|---|---|
| A command unexpectedly fails | Config issue, or a real query failure | Run `pwrs-cli ping`. It returns `{ ok, server, tokenConfigured, latencyMs, … }` and distinguishes the two. |
| `tokenConfigured: false` and later calls return 401 | The server requires auth and no token is set | Load `setup.md` only if the user asks about configuring `pwrs-cli`. Otherwise report that the token is missing. |
| `report brief` or `report compare` rejects the id | A `#479`-style displayNumber was passed instead of a UUID `reportId` | Run `pwrs-cli report resolve 479` and use the matching `reportId`. |
| `--failure-category` does not match | Category values are heuristic-emitted strings | Run `pwrs-cli category list` first for exact spellings. |
| A list looks truncated | `hasMore: true` on a paginated command | Pass `--offset` (where supported) or raise `--limit`. |
| A relative date range is rejected or ignored | Time-windowed commands take `--from` / `--to`; there is no `--since` flag | Compute ISO dates (`YYYY-MM-DD` or a full ISO timestamp) yourself. |
| `llmAnalysis: null` on a failing run | Analysis has not been generated yet | Pull `pwrs-cli test failure-context` and reason from the `evidence` envelope rather than waiting. |
| Results span the wrong project, or none | Project names were guessed, or `--project` was omitted across multiple projects | Run `pwrs-cli project list` and use an exact name from that list. |

## Loading the other docs

- **`references/quick-reference.md`** - goal-to-command table, list defaults, and return shapes. Read when you need the command for a goal.
- **`references/clusters.md`** - cluster anchors, lifecycle, and verdict vocabularies. Read when `cluster` is present or you need a verdict field.
- **`references/regressions.md`** - regression commands, filters, and the investigation steps. Read when `regression` is present or the user asks what broke recently.
- **`references/gotchas.md`** - score, category, attachment, pagination, and error-shape pitfalls. Read before interpreting those fields.
- **`setup.md`** - one-time setup (server URL, API token, default project). Load only if the user asks about configuring `pwrs-cli`.
- **`authoring.md`** - write commands (`analysis-submit`, `summary-submit`, `feedback`). Load only when the user explicitly asks you to author an analysis, submit a summary, or dissent on an existing one. Never overwrite a persisted analysis without that explicit ask.
