# Code assistant

Give a coding assistant (Claude Code, Codex, Cursor, OpenCode, pi, Grok Build, GitHub Copilot, ZCode, OMP, or another assistant that reads a skill folder) access to your reports data. Instead of inventing what went wrong, the agent has access to test history, LLM analyses, your feedback, and failure clusters from the server.

Two pieces responsible for this:

- **[`@shelex/pwrs-cli`](https://www.npmjs.com/package/@shelex/pwrs-cli)**: a tiny CLI. Zero runtime dependencies. JSON in, JSON out.
- **`playwright-reports` skill** (`packages/skill/skills/playwright-reports/`): a skill directory with `SKILL.md`, `setup.md`, `authoring.md`, and `references/`. It tells the agent when to call the CLI and how to read what comes back. Claude Code, Codex, and the Grok Build terminal can also install it from this repo's Claude marketplace.

> ask your agent "*why is login test failing?*", "*what's flaky this week?*", "*what is the current state of the test project qa:main*" and it fetches the relevant context, and comes back with an answer based on the actual data.

---

## Connect the CLI to an assistant

The assistant can call the CLI only after three steps: install `pwrs-cli`, point it at the server, and install or point the skill so the assistant finds the instructions.

### Step 1: install the CLI

```bash
npm install -g @shelex/pwrs-cli
pwrs-cli --help
```

`pwrs-cli` has to be on the `PATH` the assistant uses when it runs a command.

Point it at your server:

```bash
pwrs-cli config set server https://reports.example.com
pwrs-cli config set token <api-token>   # skip if the server runs without API_TOKEN
```

The saved config lives at `~/.config/pwrs-cli/config.json` on Linux and macOS, and `%USERPROFILE%\.config\pwrs-cli\config.json` on Windows.

**Env vars override the saved config** (handy for debugging):

| Var | What |
|-----|------|
| `PWRS_SERVER_URL` | Server URL |
| `PWRS_API_TOKEN` | API token |
| `PWRS_PROJECT` | Default `--project` for every command (explicit `--project` still wins) |

Check the connection:

```bash
pwrs-cli ping
```

### Step 2: install or point the skill

Install the whole skill directory. `SKILL.md` points at `setup.md`, `authoring.md`, and `references/`, so a lone `SKILL.md` is incomplete.

The canonical copy lives at [`packages/skill/skills/playwright-reports`](https://github.com/Shelex/playwright-reports-server/tree/main/packages/skill/skills/playwright-reports). Assistants discover skills from the project they are opened in, or from the user skill folder. Install the skill into the project or the user folder.

#### Marketplace install

This repo publishes one marketplace, `.claude-plugin/marketplace.json`, named `playwright-reports-server`. The plugin is `playwright-reports`. Claude Code, Codex, and the Grok Build terminal can install from that marketplace.

Claude Code, in a session:

```
/plugin marketplace add shelex/playwright-reports-server
/plugin install playwright-reports
```

Codex reads `.claude-plugin/marketplace.json` as a legacy marketplace:

```bash
codex plugin marketplace add shelex/playwright-reports-server
codex plugin add playwright-reports@playwright-reports-server
```

Start a new Codex session after the install so the bundled skill loads.

Grok Build terminal also reads `.claude-plugin/marketplace.json`:

```bash
grok plugin marketplace add shelex/playwright-reports-server
grok plugin install playwright-reports@playwright-reports-server --trust
```

Local checkout of this repo:

```
/plugin marketplace add /path/to/playwright-reports-server
/plugin install playwright-reports
```

```bash
codex plugin marketplace add /path/to/playwright-reports-server
codex plugin add playwright-reports@playwright-reports-server
```

```bash
grok plugin marketplace add /path/to/playwright-reports-server
grok plugin install playwright-reports@playwright-reports-server --trust
```

#### Install with `pwrs-cli`

Cursor, OpenCode, and pi install with `pwrs-cli skill install`. The same command works for every supported assistant. The CLI ships the whole skill directory.

```bash
pwrs-cli skill install cursor
pwrs-cli skill install opencode
pwrs-cli skill install pi
pwrs-cli skill install <assistant> --scope project
```

The default scope is user. The command copies `SKILL.md`, `setup.md`, `authoring.md`, and `references/`, then prints the files and destination. It copies files. It does not create a symlink. An unknown assistant fails with the supported names.

User installs use the platform home directory. On Linux and macOS that is `~`. On Windows it is `%USERPROFILE%`, except Devin, which uses `%APPDATA%`.

| Assistant | User, Linux and macOS | User, Windows | Project (`--scope project`) |
|-----------|------------------------|---------------|-----------------------------|
| `claude` | `~/.claude/skills/playwright-reports` | `%USERPROFILE%\.claude\skills\playwright-reports` | `.claude/skills/playwright-reports` |
| `codex` | `~/.agents/skills/playwright-reports` | `%USERPROFILE%\.agents\skills\playwright-reports` | `.agents/skills/playwright-reports` |
| `cursor` | `~/.cursor/skills/playwright-reports` | `%USERPROFILE%\.cursor\skills\playwright-reports` | `.cursor/skills/playwright-reports` |
| `opencode` | `~/.config/opencode/skills/playwright-reports` | `%USERPROFILE%\.config\opencode\skills\playwright-reports` | `.opencode/skills/playwright-reports` |
| `pi` | `~/.pi/agent/skills/playwright-reports` | `%USERPROFILE%\.pi\agent\skills\playwright-reports` | `.pi/skills/playwright-reports` |
| `grok` | `~/.grok/skills/playwright-reports` | `%USERPROFILE%\.grok\skills\playwright-reports` | `.grok/skills/playwright-reports` |
| `copilot` | `~/.copilot/skills/playwright-reports` | `%USERPROFILE%\.copilot\skills\playwright-reports` | `.github/skills/playwright-reports` |
| `zcode` | `~/.zcode/skills/playwright-reports` | `%USERPROFILE%\.zcode\skills\playwright-reports` | `.zcode/skills/playwright-reports` |
| `omp` | `~/.omp/agent/skills/playwright-reports` | `%USERPROFILE%\.omp\agent\skills\playwright-reports` | `.omp/skills/playwright-reports` |
| `gemini` | `~/.gemini/skills/playwright-reports` | `%USERPROFILE%\.gemini\skills\playwright-reports` | `.gemini/skills/playwright-reports` |
| `qwen` | `~/.qwen/skills/playwright-reports` | `%USERPROFILE%\.qwen\skills\playwright-reports` | `.qwen/skills/playwright-reports` |
| `zed` | `~/.agents/skills/playwright-reports` | `%USERPROFILE%\.agents\skills\playwright-reports` | `.agents/skills/playwright-reports` |
| `cline` | `~/.cline/skills/playwright-reports` | `%USERPROFILE%\.cline\skills\playwright-reports` | `.cline/skills/playwright-reports` |
| `kiro` | `~/.kiro/skills/playwright-reports` | `%USERPROFILE%\.kiro\skills\playwright-reports` | `.kiro/skills/playwright-reports` |
| `devin` | `~/.config/devin/skills/playwright-reports` | `%APPDATA%\devin\skills\playwright-reports` | `.devin/skills/playwright-reports` |
| `junie` | `~/.junie/skills/playwright-reports` | `%USERPROFILE%\.junie\skills\playwright-reports` | `.junie/skills/playwright-reports` |
| `roo` | `~/.roo/skills/playwright-reports` | `%USERPROFILE%\.roo\skills\playwright-reports` | `.roo/skills/playwright-reports` |
| `amp` | `~/.config/agents/skills/playwright-reports` | `%USERPROFILE%\.config\agents\skills\playwright-reports` | `.agents/skills/playwright-reports` |
| `factory` | `~/.factory/skills/playwright-reports` | `%USERPROFILE%\.factory\skills\playwright-reports` | `.factory/skills/playwright-reports` |
| `kilo` | `~/.kilo/skills/playwright-reports` | `%USERPROFILE%\.kilo\skills\playwright-reports` | `.kilo/skills/playwright-reports` |
| `freebuff` | `~/.agents/skills/playwright-reports` | `%USERPROFILE%\.agents\skills\playwright-reports` | `.agents/skills/playwright-reports` |
| `antigravity` | `~/.gemini/config/skills/playwright-reports` | `%USERPROFILE%\.gemini\config\skills\playwright-reports` | `.agents/skills/playwright-reports` |

On Windows, ZCode reads `HOME` when that variable is set. `pwrs-cli skill install zcode` follows the same rule. Cursor also reads `~/.agents/skills` and `%USERPROFILE%\.agents\skills`. OpenCode, pi, Copilot, and several other assistants also read those shared folders. The table is the folder this command writes.

To build the CLI from source locally, put that build on `PATH` so the assistant can run `pwrs-cli`. The built `dist/bin.js` is not executable by itself, so the command on `PATH` has to call `node`.

macOS and Linux, from the repo root:

```bash
pnpm install
pnpm --filter @shelex/pwrs-cli run build
mkdir -p "$HOME/.local/bin"
printf '%s\n' '#!/usr/bin/env bash' "exec node \"$(pwd)/packages/cli/dist/bin.js\" \"\$@\"" > "$HOME/.local/bin/pwrs-cli"
chmod +x "$HOME/.local/bin/pwrs-cli"
export PATH="$HOME/.local/bin:$PATH"
```

Windows PowerShell, from the repo root:

```powershell
pnpm install
pnpm --filter @shelex/pwrs-cli run build
$binDir = Join-Path $env:USERPROFILE ".local\bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null
$cli = (Resolve-Path "packages\cli\dist\bin.js").Path
@"
@echo off
node "$cli" %*
"@ | Set-Content -Path (Join-Path $binDir "pwrs-cli.cmd") -Encoding ascii
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not (($userPath -split ";") -contains $binDir)) {
  [Environment]::SetEnvironmentVariable("Path", "$binDir;$userPath", "User")
}
$env:Path = "$binDir;$env:Path"
```

#### Manual copy

A manual whole-folder copy is the fallback. Copy the whole `playwright-reports` directory into the assistant skill folder from the table. Do not copy only `SKILL.md`.

Linux and macOS, from a clone of this repo:

```bash
cp -R packages/skill/skills/playwright-reports ~/.cursor/skills/playwright-reports
```

Windows PowerShell:

```powershell
Copy-Item -Recurse packages\skill\skills\playwright-reports $env:USERPROFILE\.cursor\skills\playwright-reports
```

Swap the destination for the folder in the table. Restart or reload the assistant after the copy so it picks up the skill. The skill then tells the assistant to run `pwrs-cli`.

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
