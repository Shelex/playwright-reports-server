# Code assistant

Give a coding assistant (Claude Code, Mistral Vibe, Codex, Cursor, Continue, Copilot Chat, or another assistant that is shipping next week) access to your reports data. Instead of inventing what went wrong, the agent has access to test history, LLM analyses, your feedback, and failure clusters from the server.

Two pieces responsible for this:

- **[`@shelex/pwrs-cli`](https://www.npmjs.com/package/@shelex/pwrs-cli)**: a tiny CLI. Zero runtime dependencies. JSON in, JSON out.
- **`playwright-reports` skill** (`packages/skill/skills/playwright-reports/`): a skill directory with `SKILL.md`, `setup.md`, `authoring.md`, and `references/`. It tells the agent when to call the CLI and how to read what comes back. Claude Code can also install it as a plugin.

> ask your agent "*why is login test failing?*", "*what's flaky this week?*", "*what is the current state of the test project qa:main*" and it fetches the relevant context, and comes back with an answer based on the actual data.

---

## Step 1: install the CLI

```bash
npm install -g @shelex/pwrs-cli
pwrs-cli --help
```

Point it at your server:

```bash
pwrs-cli config set server https://reports.example.com
pwrs-cli config set token <api-token>   # skip if the server runs without API_TOKEN
```

**Env vars override the saved config** (handy for debugging):

| Var | What |
|-----|------|
| `PWRS_SERVER_URL` | Server URL |
| `PWRS_API_TOKEN` | API token |
| `PWRS_PROJECT` | Default `--project` for every command (explicit `--project` still wins) |

---

## Step 2: install the skill

Install the whole skill directory. `SKILL.md` points at `setup.md`, `authoring.md`, and `references/`, so a lone `SKILL.md` is incomplete.

The canonical copy lives at [`packages/skill/skills/playwright-reports`](https://github.com/Shelex/playwright-reports-server/tree/main/packages/skill/skills/playwright-reports). A checkout of this repo also exposes it through discovery links:

- `.agents/skills/playwright-reports` (Codex, Cursor / Grok Build Agents Window, OpenCode, pi)
- `.claude/skills/playwright-reports` (Claude Code)
- `.grok/skills/playwright-reports` (Grok Build terminal)

Those links help people working in this clone. Assistants discover skills from the project they are opened in, or from the user home, so other projects still need an install.

### Claude Code

```
/plugin marketplace add shelex/playwright-reports-server
/plugin install playwright-reports
```

That's it. The `playwright-reports` skill is now registered.

### Install with `pwrs-cli`

The CLI ships the whole skill directory. After `pwrs-cli` is on `$PATH`:

```bash
pwrs-cli skill install <assistant>
```

`<assistant>` is one of `claude`, `codex`, `cursor`, `opencode`, `pi`, or `grok`. The default scope is user. Pass `--scope project` to install into the current project:

```bash
pwrs-cli skill install cursor
pwrs-cli skill install cursor --scope project
```

The command copies `SKILL.md`, `setup.md`, `authoring.md`, and `references/`, then prints the files and destination. An unknown assistant fails with the supported names.

| Assistant | User install | Project install (`--scope project`) |
|-----------|--------------|-------------------------------------|
| `claude` | `~/.claude/skills/playwright-reports` | `.claude/skills/playwright-reports` |
| `codex`, `cursor`, `opencode`, `pi` | `~/.agents/skills/playwright-reports` | `.agents/skills/playwright-reports` |
| `grok` | `~/.grok/skills/playwright-reports` | `./.grok/skills/playwright-reports` |

Want to build it from source locally?

```
/plugin marketplace add /path/to/playwright-reports-server
/plugin install playwright-reports
```

And symlink the local CLI build onto `$PATH`:

```bash
pnpm install
pnpm --filter @shelex/pwrs-cli run build
sudo ln -sf "$(pwd)/packages/cli/dist/bin.js" /usr/local/bin/pwrs-cli
```

### Manual copy

Copy the whole `playwright-reports` directory into the assistant skill folder. Do not copy only `SKILL.md`.

| Assistant | User folder | Project folder |
|---------|-------------|----------------|
| Claude Code | `~/.claude/skills/playwright-reports` | `.claude/skills/playwright-reports` |
| Codex, Cursor, OpenCode, pi | `~/.agents/skills/playwright-reports` | `.agents/skills/playwright-reports` |
| Grok Build terminal | `~/.grok/skills/playwright-reports` | `./.grok/skills/playwright-reports` |

From a clone of this repo:

```bash
cp -R packages/skill/skills/playwright-reports ~/.agents/skills/playwright-reports
```

Swap the destination for the folder in the table. Restart or reload the assistant after the copy so it picks up the skill.

Now ask the agent things like:

> *"why is `X` test failing?"*
> *"what's flaky this week?"*
> *"triage the latest report"*
> *"compare the last two reports for the `e2e` project"*

The skill fetches context and answers. If your model is being stubborn about picking it up automatically, ask explicitly: *"using the playwright-reports skill, find what failed in the latest report"*. Works on the most reluctant llms.

The CLI is just JSON-over-stdout. Any agent that can shell out can also use it without the skill: with `pwrs-cli` on `$PATH`, say *"use `pwrs-cli` to fetch Playwright report data when debugging tests. Run `pwrs-cli help` first to discover commands."*

---

## What the agent can ask for

The full command reference lives in [`packages/cli/README.md`](https://github.com/Shelex/playwright-reports-server/blob/main/packages/cli/README.md). The shape that matters when you're sizing your context budget:

**Drill-down (you already have an ID).** One call per entity:

```
test brief <testId>                              one-call context for one test
test analysis <testId>                           full persisted LLM markdown
test analysis-prompt <testId> --report-id <id>   the exact prompt+response we sent last
test failure-context <testId> --report-id <id>   evidence envelope, no LLM call
test history <testId> [--limit N]                per-run history + signature rollup
test find <query>                                resolve test name -> testId
test from-file <path>[:line]                     resolve spec file -> testIds
report latest [--with-failures]                  latest report brief
report brief <reportId> [--with-failures]        specific report brief
report summary <reportId>                        LLM failure summary for a report
report resolve <displayNumber>                   resolve #479 -> UUID
cluster brief <clusterId>                        drill into one failure cluster
attachment <url>                                 fetch screenshot/error-context with auth
```

**Discovery (you don't have an ID yet):**

```
project list                                     list known projects
project summary [--project P]                    LLM project health digest
report list [filters]                            filtered reports
report compare <a|latest|prev> <b|latest|prev>   diff two reports
test search [filters]                            search across tests
stats [filters]                                  aggregate health + trend deltas
cluster list [filters]                           active failure clusters
tag list / category list                         enums for filters
```

**Config:**

```
config set <server|token> <value>                persist config
config get [<key>]                               show config (token masked)
ping                                             sanity-check
--version                                        CLI version
```

### The two "brief" payloads worth knowing

`test brief` and `report brief` stitch together test detail, LLM analysis, team feedback, failure history, and failure clusters.  

---

## Date filters

ISO dates (`YYYY-MM-DD`) or full ISO timestamps. Always **explicit ranges**:

```bash
pwrs-cli test search --tier flaky --from 2026-05-13 --to 2026-05-20
pwrs-cli report list --pass-rate failing --from 2026-05-20 --to 2026-05-21
```

---

## Output and errors

Every command prints JSON to stdout. Errors go to stderr in the shape `{ "success": false, "error": "...", "kind": "http|config|unknown" }` with a non-zero exit code. Lists include pagination (`total`, `hasMore`, `limit`, `offset`).

Briefs are compact by default. Escalate with `--with-failures` when you actually need full details.

## See also

- [LLM analysis](./LLM-Analysis): the source of the analyses the CLI returns
- [LLM routing](./LLM-Routing): how those analyses can be produced by several models (fusion, council, cascade, refine)
