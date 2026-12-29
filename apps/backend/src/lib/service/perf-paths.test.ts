import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-perf-paths-'));
process.env.DATA_FOLDER = dataFolder;

const { createDatabase, closeDatabase, getDatabase } = await import('./db/db.js');
const { getKysely } = await import('./db/kysely.js');
const { migrateToLatest } = await import('./db/migrations/index.js');
const { getFailureClusters, invalidateFailureClustersCache } = await import(
  '../failure-clustering/index.js'
);
const { compareReports } = await import('./reportCompare.js');
const { buildReportPdf } = await import('../pdf/reportPdf.js');

createDatabase();
await migrateToLatest(getKysely());
const db = getDatabase();

const PROJECT = 'perf';
const createdAt = new Date().toISOString();
const reportA = 'report-a';
const reportB = 'report-b';

db.prepare(
  `INSERT INTO reports (reportID, project, title, displayNumber, createdAt, reportUrl, size)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
).run(reportA, PROJECT, 'A', 1, createdAt, `/r/${reportA}`, '1 KB');
db.prepare(
  `INSERT INTO reports (reportID, project, title, displayNumber, createdAt, reportUrl, size)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
).run(reportB, PROJECT, 'B', 2, createdAt, `/r/${reportB}`, '1 KB');

for (let i = 0; i < 6; i++) {
  db.prepare(
    `INSERT INTO tests (testId, fileId, filePath, project, title, createdAt)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(`t${i}`, `f${i}`, `tests/f${i}.ts`, PROJECT, `title ${i}`, createdAt);
}

function insertRun(reportId: string, i: number, outcome: string) {
  const details =
    outcome === 'failed'
      ? JSON.stringify({
          message: `Error: expect(locator).toHaveText('v${i}')`,
          filePath: `tests/f${i}.ts`,
        })
      : null;
  db.prepare(
    `INSERT INTO test_runs (runId, testId, fileId, project, reportId, outcome, duration, createdAt, failure_details)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(randomUUID(), `t${i}`, `f${i}`, PROJECT, reportId, outcome, 20, createdAt, details);
}

for (let i = 0; i < 6; i++) {
  insertRun(reportA, i, i < 2 ? 'failed' : 'passed');
  insertRun(reportB, i, i < 4 ? 'failed' : 'passed');
}

describe('performance-sensitive report paths', () => {
  after(() => {
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('clusters only the requested report instead of the whole window', async () => {
    invalidateFailureClustersCache();
    const windowed = await getFailureClusters({ project: PROJECT });
    invalidateFailureClustersCache();
    const scoped = await getFailureClusters({ project: PROJECT, reportId: reportA });

    assert.equal(windowed.totalFailures, 6);
    assert.equal(scoped.totalFailures, 2);
    assert.ok(scoped.clusters.length > 0);
    for (const cluster of scoped.clusters) {
      for (const test of cluster.tests) {
        assert.equal(test.lastReportId, reportA);
      }
    }
  });

  it('loads compare metadata in one batched query', () => {
    let testSelects = 0;
    const original = db.prepare.bind(db);
    db.prepare = ((sql: string) => {
      if (/from\s+"?tests"?/i.test(sql) && /testId/i.test(sql)) testSelects += 1;
      return original(sql);
    }) as typeof db.prepare;

    const compared = compareReports(reportA, reportB);
    db.prepare = original;

    assert.ok(compared.result);
    assert.equal(compared.result?.newlyFailed[0]?.title.startsWith('title '), true);
    assert.equal(testSelects, 1);
  });

  it('loads PDF screenshots one failure at a time', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let loads = 0;
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );

    const pdf = await buildReportPdf({
      report: {
        reportID: 'pdf',
        project: PROJECT,
        createdAt,
        stats: { total: 2, expected: 0, unexpected: 2, flaky: 0, skipped: 0 },
        passRate: 0,
      },
      failures: [0, 1].map((i) => ({
        testId: `t${i}`,
        title: `title ${i}`,
        location: `tests/f${i}.ts`,
        outcome: 'failed',
        loadScreenshot: async () => {
          loads += 1;
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          await new Promise((resolve) => setTimeout(resolve, 5));
          inFlight -= 1;
          return { data: png, contentType: 'image/png' };
        },
      })),
      baseUrl: 'http://localhost',
      generatedAt: createdAt,
      onePerPage: false,
    });

    assert.equal(loads, 2);
    assert.equal(maxInFlight, 1);
    assert.equal(Buffer.from(pdf).subarray(0, 5).toString(), '%PDF-');
  });
});
