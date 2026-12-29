import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import Fastify from 'fastify';

const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-llm-queue-'));
process.env.DATA_FOLDER = dataFolder;

const { createDatabase, closeDatabase, getDatabase } = await import('../service/db/db.js');
const { getKysely } = await import('../service/db/kysely.js');
const { migrateToLatest } = await import('../service/db/migrations/index.js');
const { llmTasksDb } = await import('../service/db/llmTasks.sqlite.js');
const { testDb, testAnalyticsDb } = await import('../service/db/tests.sqlite.js');
const { getFailedTestRunsInWindow } = await import('../service/db/queries/testAnalytics.js');
const { llmModelsDb } = await import('../service/db/llmModels.sqlite.js');
const { siteConfigDb } = await import('../service/db/siteConfig.sqlite.js');
const { configCache } = await import('../service/cache/config.js');
const { applyPrimaryModel } = await import('./registry.js');
const { llmService } = await import('./index.js');
const { circuitFor } = await import('./circuitBreaker.js');
const { llmAnalysisQueue } = await import('./queue/queue.js');
const { fitToContextWindow } = await import('./queue/tasks/promptFitting.js');
const { initStorage } = await import('../storage/index.js');
const { registerReportRoutes } = await import('../../routes/reports.js');
const { LLMProviderError } = await import('./types/index.js');

createDatabase();
await migrateToLatest(getKysely());
siteConfigDb.ensureSeeded();
await configCache.init();
await initStorage();

const db = getDatabase();

function insertReport(reportId: string, createdAt: string): void {
  db.prepare(
    `INSERT INTO reports (reportID, project, createdAt, reportUrl, metadata)
     VALUES (?, 'demo', ?, ?, '{}')`
  ).run(reportId, createdAt, `/reports/${reportId}/index.html`);
}

function insertTest(): void {
  db.prepare(
    `INSERT INTO tests (testId, fileId, filePath, project, title, createdAt)
     VALUES ('t1', 'f1', 'a.spec.ts', 'demo', 'fails', '2026-01-01T00:00:00.000Z')`
  ).run();
}

function insertRun(opts: {
  runId: string;
  reportId: string;
  createdAt: string;
  message: string;
}): void {
  db.prepare(
    `INSERT INTO test_runs
      (runId, testId, fileId, project, reportId, outcome, createdAt, failure_details)
     VALUES (?, 't1', 'f1', 'demo', ?, 'unexpected', ?, ?)`
  ).run(
    opts.runId,
    opts.reportId,
    opts.createdAt,
    JSON.stringify({
      message: opts.message,
      attempts: [{ attempt: 1, status: 'failed' }],
      evidence: { testSourceFrame: 'expect(page).toBeVisible()' },
    })
  );
}

function modelRow(opts: {
  id: string;
  label: string;
  baseUrl: string;
  model: string;
  primary?: boolean;
  contextWindow?: number;
}) {
  const now = new Date().toISOString();
  return {
    id: opts.id,
    label: opts.label,
    provider: 'openai',
    baseUrl: opts.baseUrl,
    apiKeyCipher: null,
    model: opts.model,
    parallelRequests: 1,
    maxTokens: null,
    contextWindow: opts.contextWindow ?? null,
    multimodalMode: 'disabled',
    testAnalysisTemperature: null,
    reportSummaryTemperature: null,
    projectSummaryTemperature: null,
    inputCostPerMTok: null,
    outputCostPerMTok: null,
    sortOrder: opts.primary ? 0 : 1,
    isPrimary: opts.primary ? 1 : 0,
    enabled: 1,
    concurrencyGroupId: null,
    lastTestedAt: now,
    lastError: null,
    createdAt: now,
    updatedAt: now,
  };
}

async function startMock(opts: {
  model: string;
  status?: number;
  content?: string;
  contextLength?: number;
}): Promise<{ baseUrl: string; calls: string[]; close: () => Promise<void> }> {
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk as Buffer));
    req.on('end', () => {
      calls.push(`${req.method} ${req.url}`);
      if (req.url?.endsWith('/models')) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [{ id: opts.model, context_length: opts.contextLength ?? 128_000 }],
          })
        );
        return;
      }
      if (opts.status && opts.status >= 400) {
        res.writeHead(opts.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'provider down' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          model: opts.model,
          choices: [
            {
              message: {
                content: opts.content ?? 'The button never appeared.\n\nCategory: timeout',
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 8, total_tokens: 18 },
        })
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('mock server has no port');
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    calls,
    close: () =>
      new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

async function waitFor(predicate: () => boolean, timeoutMs = 8_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('timed out waiting for condition');
}

describe('LLM analysis inputs and queue', () => {
  after(async () => {
    llmAnalysisQueue.stop();
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('loads the requested report run even when it is older than the latest 50', () => {
    insertTest();
    insertReport('old-report', '2026-01-01T00:00:00.000Z');
    insertRun({
      runId: 'run-old',
      reportId: 'old-report',
      createdAt: '2026-01-01T00:00:00.000Z',
      message: 'old failure',
    });
    for (let i = 0; i < 50; i++) {
      const reportId = `new-${i}`;
      const createdAt = `2026-02-${String((i % 28) + 1).padStart(2, '0')}T00:00:00.000Z`;
      insertReport(reportId, createdAt);
      insertRun({
        runId: `run-new-${i}`,
        reportId,
        createdAt,
        message: `newer failure ${i}`,
      });
    }

    const recent = testDb.getTestRuns('t1', 'f1', 'demo');
    assert.equal(recent.length, 50);
    assert.equal(
      recent.some((run) => run.reportId === 'old-report'),
      false
    );
    const requested = testDb.getTestRunForReport('t1', 'f1', 'demo', 'old-report');
    assert.equal(requested?.failureDetails?.includes('old failure'), true);
  });

  it('includes failures whose timestamp equals the window end', () => {
    const stamp = '2026-03-01T12:00:00.000Z';
    insertReport('window-report', stamp);
    insertRun({
      runId: 'run-window',
      reportId: 'window-report',
      createdAt: stamp,
      message: 'window failure',
    });
    const runs = getFailedTestRunsInWindow(db, 'demo', '2026-03-01T00:00:00.000Z', stamp);
    assert.equal(
      runs.some((run) => run.reportId === 'window-report'),
      true
    );
  });

  it('backfills one latest failure per test and skips a task already queued', () => {
    const before = testAnalyticsDb.getFailedTestsWithoutAnalysis();
    const forTest = before.filter((row) => row.testId === 't1');
    assert.equal(forTest.length, 1);
    const latest = db
      .prepare(
        `SELECT reportId FROM test_runs
         WHERE testId = 't1' AND failure_details IS NOT NULL
         ORDER BY createdAt DESC, reportId DESC LIMIT 1`
      )
      .get() as { reportId: string };
    assert.equal(forTest[0]?.reportId, latest.reportId);

    llmTasksDb.createTask('test_analysis', {
      reportId: latest.reportId,
      testId: 't1',
      fileId: 'f1',
      project: 'demo',
    });
    const afterQueue = testAnalyticsDb
      .getFailedTestsWithoutAnalysis()
      .filter((row) => row.testId === 't1');
    assert.equal(afterQueue.length, 0);
  });

  it('counts and lists only parent tasks, and deletes children with the parent', () => {
    const parent = llmTasksDb.createTask('test_analysis', {
      testId: 't1',
      fileId: 'f1',
      project: 'demo',
      reportId: 'old-report',
    });
    llmTasksDb.complete(parent.id, 'done', 'timeout', 'parent-model');
    llmTasksDb.recordFailedAttempt({
      parentTaskId: parent.id,
      type: 'test_analysis',
      model: 'child-only-model',
      baseUrl: 'http://example',
      error: 'fallback failed',
    });

    const stats = llmTasksDb.getStats();
    const listed = llmTasksDb.getTasksPaginated({ limit: 100, offset: 0 });
    assert.equal(stats.failed, 0);
    assert.equal(listed.total, listed.data.length);
    assert.equal(
      listed.data.every((row) => row.parentTaskId == null),
      true
    );
    assert.equal(llmTasksDb.getDistinctModels().includes('child-only-model'), false);
    assert.equal(llmTasksDb.getDistinctModels().includes('parent-model'), true);

    llmTasksDb.bulkDelete([parent.id]);
    assert.equal(llmTasksDb.getRoleChildren(parent.id).length, 0);
    assert.equal(llmTasksDb.getById(parent.id), null);

    const pruned = llmTasksDb.createTask('report_summary', {
      reportId: 'old-report',
      project: 'demo',
    });
    llmTasksDb.complete(pruned.id, 'summary', null, 'parent-model');
    llmTasksDb.recordFailedAttempt({
      parentTaskId: pruned.id,
      type: 'report_summary',
      model: 'child-only-model',
      error: 'nope',
    });
    db.prepare(`UPDATE llm_tasks SET completedAt = '2020-01-01T00:00:00.000Z' WHERE id = ?`).run(
      pruned.id
    );
    llmTasksDb.pruneCompletedOlderThan('2021-01-01T00:00:00.000Z');
    assert.equal(llmTasksDb.getById(pruned.id), null);
    assert.equal(llmTasksDb.getRoleChildren(pruned.id).length, 0);
  });

  it('fits a prompt to the routed model window instead of leaving it oversized', async () => {
    const prompt = {
      segments: [
        {
          id: 'body',
          role: 'user' as const,
          stable: false,
          content: 'failure detail '.repeat(4_000),
        },
      ],
    };
    const fitted = await fitToContextWindow(prompt, 1_000, {
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:9/v1',
      apiKey: '',
      model: 'small',
      contextWindow: 8_000,
      multimodalMode: 'disabled',
    });
    assert.ok(fitted.prompt.segments[0].content.length < prompt.segments[0].content.length);
  });

  it('rejects report analysis when no model is configured', async () => {
    llmService.clearConfig();
    const app = Fastify();
    await registerReportRoutes(app);
    const response = await app.inject({ method: 'POST', url: '/api/report/old-report/analyze' });
    assert.equal(response.statusCode, 400);
    assert.match(response.body, /not configured/);
    const queued = db
      .prepare(
        `SELECT COUNT(*) AS n FROM llm_tasks WHERE reportId = 'old-report' AND status = 'queued'`
      )
      .get() as { n: number };
    assert.equal(queued.n, 0);
    await app.close();
  });

  it('wakes queued tasks when a primary model is set, and falls back when the primary circuit is open', async () => {
    const primary = await startMock({ model: 'primary-model', status: 500 });
    const fallback = await startMock({
      model: 'fallback-model',
      content: 'Fallback saw this failure.\n\nCategory: timeout',
    });

    try {
      db.prepare(`DELETE FROM llm_tasks`).run();
      const task = llmTasksDb.createTask('test_analysis', {
        reportId: 'old-report',
        testId: 't1',
        fileId: 'f1',
        project: 'demo',
      });
      llmAnalysisQueue.start();
      await new Promise((resolve) => setTimeout(resolve, 200));
      assert.equal(llmTasksDb.getById(task.id)?.status, 'queued');

      llmModelsDb.insert(
        modelRow({
          id: 'primary',
          label: 'Primary',
          baseUrl: primary.baseUrl,
          model: 'primary-model',
          primary: true,
        })
      );
      llmModelsDb.insert(
        modelRow({
          id: 'fallback',
          label: 'Fallback',
          baseUrl: fallback.baseUrl,
          model: 'fallback-model',
        })
      );
      const cfg = siteConfigDb.get();
      siteConfigDb.set({ llm: { ...cfg.llm, featureEnabled: true, useFallbackChain: true } });
      configCache.onChanged(siteConfigDb.get());

      await applyPrimaryModel();
      llmAnalysisQueue.notifyConfigChanged();
      await waitFor(() => {
        const status = llmTasksDb.getById(task.id)?.status;
        return status === 'completed' || status === 'failed';
      });
      assert.equal(llmTasksDb.getById(task.id)?.status, 'completed');

      // Primary is failing. Open its circuit and queue another analysis.
      for (let i = 0; i < 5; i++) {
        circuitFor('primary', 'Primary').onFailure(
          new LLMProviderError('down', 'server_error', 500)
        );
      }
      assert.equal(circuitFor('primary').isBlocking(), true);

      const second = llmTasksDb.createTask('test_analysis', {
        reportId: 'window-report',
        testId: 't1',
        fileId: 'f1',
        project: 'demo',
      });
      llmAnalysisQueue.notifyConfigChanged();
      await waitFor(() => {
        const status = llmTasksDb.getById(second.id)?.status;
        return status === 'completed' || status === 'failed';
      });
      const finished = llmTasksDb.getById(second.id);
      assert.equal(finished?.status, 'completed');
      assert.equal(finished?.model, 'fallback-model');
      assert.equal(
        fallback.calls.some((call) => call.includes('/chat/completions')),
        true
      );
    } finally {
      await primary.close();
      await fallback.close();
    }
  });
});
