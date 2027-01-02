# Playwright Reports Server

A self-hosted home for your Playwright test results. Stores reports, merges sharded runs, tracks flakiness over time, and (optionally) runs LLM failure analysis you can read from the UI or pipe into your code assistant.

What you get:

- **Reports & results storage**: keep HTML reports in one place, view them without downloading.
- **Sharded run merging**: server-side equivalent of [`playwright merge-reports`](https://playwright.dev/docs/test-sharding), without scripting the post-step.
- **GitHub Sync**: pull Playwright artifacts from GitHub Actions on a cron without touching workflow files.
- **Overview and Analytics dashboards**: statuses, pass-rate trends, slow tests, failure categories, failure clusters.
- **Test flakiness & quarantine**: score test stability, optionally skip the noisiest.
- **LLM failure analysis**: pick any OpenAI-compatible or Anthropic-format provider; analyses surface inline on each report and on the dashboard. Bring your own token casino.
- **Code-agent integration**: the [`pwrs-cli`](https://www.npmjs.com/package/@shelex/pwrs-cli) plus the `playwright-reports` skill exposes failure context to Claude Code, Codex, Cursor, OpenCode, pi, Grok Build, GitHub Copilot, ZCode, OMP, and other assistants. See [Install the code assistant skill](#install-the-code-assistant-skill).
- **Notifications**: send report details and summaries to Slack or any webhook. Event rules on upload, schedule rules on cron, delivery log. See [notifications docs](https://shelex.github.io/playwright-reports-server/Notifications).
- **Pluggable storage**: local filesystem, S3-compatible, or Azure Blob, see [storage docs](https://shelex.github.io/playwright-reports-server/Storage).
- **Granular cleanup**: retention rules per artifact type - traces, videos, screenshots, whole report folders, or records and history.  See [cleanup docs](https://shelex.github.io/playwright-reports-server/Cleanup).
- **Accounts, roles, and SSO**: optional auth, off by default; set `API_TOKEN` to turn it on. Cookie sessions with scrypt-hashed passwords, three roles (admin / member / readonly), invite-only onboarding, scoped API keys for CI and the CLI, and optional single sign-on via GitHub, Google, or any OIDC provider (Okta and friends). See [Authentication](https://shelex.github.io/playwright-reports-server/Authentication).
- **Persistent state** with SQLite and [Litestream](https://litestream.io) replication for S3 and Azure Blob storages. See [storage](https://shelex.github.io/playwright-reports-server/Storage).

## Demo

[demo.shelex.dev](https://demo.shelex.dev)

## Getting started

### Prerequisites

- Node.js v24+
- pnpm v11+

### Install & run

```bash
git clone https://github.com/Shelex/playwright-reports-server.git
cd playwright-reports-server
pnpm install
```

**Production:**

```bash
pnpm run build && pnpm run start
```

Server listens on port `3001` by default (configurable via `PORT`) and serves both the API and the built SPA from one process. Open `http://localhost:3001`.

**Development:**

```bash
pnpm run dev
```

Backend on `:3001`, Vite dev frontend on `:3000`. The frontend proxies `/api/*` to `:3001`, so during dev you can hit either port for the UI.

All persistent state lives in `apps/backend/data/` for `pnpm run start` and `dev`, or `/app/data/` in the Docker image. Back this up to keep reports, results, and the SQLite metadata file safe. Or don't.  

### Docker

```bash
docker run -p 3001:3001 -v /path/on/host:/app/data \
  ghcr.io/shelex/playwright-reports-server:latest
```

Full deployment options: see **[Deployment](https://shelex.github.io/playwright-reports-server/Deployment)**.

## Install the code assistant skill

The skill lives at `packages/skill/skills/playwright-reports`. Install the whole directory (`SKILL.md`, `setup.md`, `authoring.md`, and `references/`). Do not paste only `SKILL.md` into `AGENTS.md` or `.cursor/rules`.

Connect the CLI first, then install or point the skill so the assistant can call it:

```bash
npm install -g @shelex/pwrs-cli
pwrs-cli config set server https://reports.example.com
pwrs-cli config set token <api-token>
```

**Marketplace**

Claude Code, in a session:

```
/plugin marketplace add shelex/playwright-reports-server
/plugin install playwright-reports
```

Codex reads this repo's Claude marketplace:

```bash
codex plugin marketplace add shelex/playwright-reports-server
codex plugin add playwright-reports@playwright-reports-server
```

Grok Build terminal also reads that marketplace:

```bash
grok plugin marketplace add shelex/playwright-reports-server
grok plugin install playwright-reports@playwright-reports-server --trust
```

**pwrs-cli**

Cursor, OpenCode, and pi install with:

```bash
pwrs-cli skill install cursor
pwrs-cli skill install opencode
pwrs-cli skill install pi
```

The same command installs the skill for the other supported assistants:

```bash
pwrs-cli skill install <assistant>
pwrs-cli skill install <assistant> --scope project
```

`<assistant>` is `claude`, `codex`, `cursor`, `opencode`, `pi`, `grok`, `copilot`, `zcode`, `omp`, `gemini`, `qwen`, `zed`, `cline`, `kiro`, `devin`, `junie`, `roo`, `amp`, `factory`, `kilo`, `freebuff`, or `antigravity`. The default scope is user. The command copies the whole skill directory and prints the destination. User installs go under the platform home directory: `~` on Linux and macOS, `%USERPROFILE%` on Windows. Devin user installs on Windows go to `%APPDATA%\devin\skills\playwright-reports`.

**Manual copy**

Copy the whole `packages/skill/skills/playwright-reports` directory into that assistant's skill folder. A manual whole-folder copy is the fallback. Do not copy only `SKILL.md`. Folder list, Windows paths, and marketplace details: [Code Assistant Integration](https://shelex.github.io/playwright-reports-server/Code-Assistant).

## Documentation

The detailed docs live in the **[docs site](https://shelex.github.io/playwright-reports-server/)**:

| Topic | Page |
|-------|------|
| Every env var | [Configuration](https://shelex.github.io/playwright-reports-server/Configuration) |
| Accounts, roles, sessions, API keys, SSO | [Authentication](https://shelex.github.io/playwright-reports-server/Authentication) |
| `fs` / `s3` / `azure` backends and Litestream replication | [Storage](https://shelex.github.io/playwright-reports-server/Storage) |
| Title, logo, favicon, header links | [White‐label](https://shelex.github.io/playwright-reports-server/White-label) |
| Deployment | [Deployment](https://shelex.github.io/playwright-reports-server/Deployment) |
| How to upload reports | [Uploading Reports](https://shelex.github.io/playwright-reports-server/Uploading-Reports) |
| Analytics stats, trends, failure clustering strategies | [Analytics](https://shelex.github.io/playwright-reports-server/Analytics-Dashboard) |
| Flakiness scoring, quarantine, reporter-side skip | [Test Management](https://shelex.github.io/playwright-reports-server/Test-Management) |
| LLM analysis | [LLM Analysis](https://shelex.github.io/playwright-reports-server/LLM-Analysis) |
| Code assistant skill and `pwrs-cli` install | [Code Assistant Integration](https://shelex.github.io/playwright-reports-server/Code-Assistant) |
| Slack & webhook notifications, event + schedule rules, templates, delivery log | [Notifications](https://shelex.github.io/playwright-reports-server/Notifications) |
