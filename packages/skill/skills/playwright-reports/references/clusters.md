<!-- cspell:words pwrs unclustered quarantineable -->

# Clusters and verdicts

Read this file when `cluster` is present, when you drill into `cluster brief`, or when you need the report or project verdict vocabulary.

## Cluster anchors

`cluster.anchor` is the deterministic fix target, discriminated by `anchor.kind`:

- `fixture` → `{verb, phase, filePath}` - a `beforeAll`/`beforeEach`/`afterAll`/`afterEach` hook failed and cascaded. Fix the hook once.
- `selector` → `{verb, selector}` - N tests share a failing Playwright locator. Usually one UI drift breaking many tests; fix the selector or the element.
- `frame` → `{verb, frame}` - N tests crash at the same `file:line` of app code. The frame is the literal fix location.
- `signature` → `{verb, signature}` - N tests share a normalized error signature but no extractable fixture/selector/frame. Usually a deep-stack pattern (timeouts, framework errors) the extractors can't pin to one line. No single fix location - start from `sampleError` + the per-member `failure-context`, and look for a common cause (shared timeout budget, flaky dependency, infra).
- `unmatched` → `{testId, fileId, project}` - no extractable shared mechanism. Treat as a single-test failure; the cluster only groups repeated occurrences of the same test.

Each cluster carries `confidence: 'high' | 'medium' | 'low'`. `cluster list` returns anchor + counts only - drill into `cluster brief <id>` for the full membership. In `test brief`, `cluster.otherTests` is capped at 5; when `cluster.otherTestsTruncated: true`, use `cluster brief` for the full roster (`cluster.otherTestsTotal` is the true size).

## Cluster lifecycle

`lifecycle`: `active` (recent failures, not resolved) | `resolved` (fix landed or auto-resolved; carries `resolution: {resolvedAt, note?, manual}`) | `unattributed` (no override, treated as active). `cluster list` returns active only; pass `--include-resolved` for all. If resolved + failures reappeared → `cluster reopen`. If `resolution.note` is set, read it first.

## Verdict vocabularies

| Source | Field | Values |
|---|---|---|
| `report summary` | `summary.llmSummaryStructured.verdict` | `isolated` / `clustered` / `widespread` / `systemic` |
| `project summary` | `summary.structured.verdict` | `healthy` / `stabilizing` / `degrading` / `failing` |

`structured.sections[].codeRefs[]` carry pre-resolved `{ kind, testId?, fileId?, filePath?, line? }` pointers - jump straight to the implicated tests/files.
