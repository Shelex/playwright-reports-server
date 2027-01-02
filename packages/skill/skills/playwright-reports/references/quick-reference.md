<!-- cspell:words pwrs unclustered quarantineable -->

# Quick reference

Read this file when you need the command for a goal, a list default, or the shape a command returns.

| Goal | Command | Returns |
|---|---|---|
| Triage a known test | `pwrs-cli test brief <testId>` | signals + latest failure + LLM analysis + cluster |
| Triage a whole report | `pwrs-cli report brief <reportId>` | stats + cluster summary + sample failures |
| Latest report (sugar) | `pwrs-cli report latest [--project p]` | same as `report brief` on the most recent |
| Find by test name | `pwrs-cli test find "fragment"` | `matches[].testId` |
| Find by file path | `pwrs-cli test from-file <path>[:line]` | `matches[].testId`, line-ranked |
| What's flaky now | `pwrs-cli test search --tier flaky` | filtered test roster |
| What ran in a window | `pwrs-cli report list --from --to` | paginated reports |
| Active failure clusters | `pwrs-cli cluster list` | top clusters by impact |
| All clusters incl. resolved | `pwrs-cli cluster list --include-resolved` | full list with lifecycle state |
| Drill into a cluster | `pwrs-cli cluster brief <id>` | full member roster |
| Active regressions (broke recently) | `pwrs-cli regression list [--active] [--sort impact\|recent\|oldest]` | tests in green→red state with commit attribution |
| Diff two reports | `pwrs-cli report compare A B` | newlyFailed / fixed / stillFailing / … |
| Per-run history of a test | `pwrs-cli test history <testId>` | runs + signatureGroups |
| Verdict on a report | `pwrs-cli report summary <id>` | persisted LLM summary + verdict |
| Project health digest | `pwrs-cli project summary` | persisted LLM project summary + verdict |
| Numeric stats | `pwrs-cli stats --from --to` | pass rate, trends, slowest |
| Raw failure evidence | `pwrs-cli test failure-context <id> --report-id <r>` | typed evidence envelope |
| Inspect the prompt we sent | `pwrs-cli test analysis-prompt <id> --report-id <r>` | verbatim prompt + response |
| Full LLM markdown | `pwrs-cli test analysis <testId>` | unmodified analysis |
| `#479` → UUID | `pwrs-cli report resolve 479` | matching reportIds |
| Discover projects/tags/categories | `pwrs-cli project list` / `tag list` / `category list` | string arrays |
| Attachment metadata | `pwrs-cli attachment <url>` | URL + content-type + bytes (HEAD) |
| Sanity check | `pwrs-cli ping` | server + token + latency |

All list-returning commands carry `total` + `hasMore`. Defaults: `report list`/`test search`/`report compare` = 20, `cluster list` = 10, `test history` = 20 (max 50), `regression list` = 25 (max 200). For exact flags run `pwrs-cli help <group>` or `pwrs-cli <command> --help`.
