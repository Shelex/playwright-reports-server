import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { ReportHistory } from '../../storage/types.js';
import { histogramDecode, histogramTotal } from '../dailyTotals/histogram.js';

const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-report-refresh-'));
process.env.DATA_FOLDER = dataFolder;

const { createDatabase, closeDatabase, getDatabase } = await import('./db.js');
const { getKysely } = await import('./kysely.js');
const { migrateToLatest } = await import('./migrations/index.js');
const { reportDb } = await import('./reports.sqlite.js');
const { testDb } = await import('./tests.sqlite.js');
const { dailyTotalsDb } = await import('./dailyTotals.sqlite.js');
const { siteConfigDb } = await import('./siteConfig.sqlite.js');

createDatabase();
await migrateToLatest(getKysely());
siteConfigDb.ensureSeeded();

const TEST_ID = 'login-test';
const FILE_ID = 'login-file';
const FILE_PATH = 'tests/login.spec.ts';
const TITLE = 'logs in';

function report(reportID: string, project: string, createdAt: string): ReportHistory {
  return {
    reportID,
    project,
    title: reportID,
    createdAt,
    reportUrl: `/api/serve/${reportID}/index.html`,
    size: '1 KB',
    sizeBytes: 1024,
    metadata: { actualWorkers: 1 },
    startTime: Date.parse(createdAt),
    duration: 1000,
    files: [],
    stats: { total: 1, expected: 1, unexpected: 0, flaky: 0, skipped: 0 },
  };
}

function seedRun(opts: {
  reportID: string;
  project: string;
  createdAt: string;
  outcome: string;
  duration: number;
}): void {
  reportDb.onCreated(report(opts.reportID, opts.project, opts.createdAt));
  testDb.createTest(
    {
      testId: TEST_ID,
      fileId: FILE_ID,
      filePath: FILE_PATH,
      project: opts.project,
      title: TITLE,
    },
    opts.createdAt
  );
  testDb.createTestRun({
    testId: TEST_ID,
    fileId: FILE_ID,
    project: opts.project,
    reportId: opts.reportID,
    outcome: opts.outcome,
    duration: opts.duration,
    createdAt: opts.createdAt,
  });
  testDb.refreshTestStatCols(TEST_ID, FILE_ID, opts.project);
  dailyTotalsDb.applyReportRuns(opts.reportID, opts.project, [
    {
      project: opts.project,
      outcome: opts.outcome,
      duration: opts.duration,
      createdAt: opts.createdAt,
      testId: TEST_ID,
      fileId: FILE_ID,
    },
  ]);
}

function testRow(project: string) {
  return getDatabase()
    .prepare(
      `SELECT totalRuns, latestOutcome, flakinessScore, quarantined, quarantineReason, quarantineFixedAt
       FROM tests WHERE testId = ? AND fileId = ? AND project = ?`
    )
    .get(TEST_ID, FILE_ID, project) as
    | {
        totalRuns: number;
        latestOutcome: string | null;
        flakinessScore: number | null;
        quarantined: number;
        quarantineReason: string | null;
        quarantineFixedAt: string | null;
      }
    | undefined;
}

function dayTotals(project: string, day: string) {
  return getDatabase()
    .prepare(
      `SELECT runs, durationCount, durationBuckets FROM daily_test_totals WHERE project = ? AND day = ?`
    )
    .get(project, day) as
    | { runs: number; durationCount: number; durationBuckets: Buffer | null }
    | undefined;
}

describe('report delete and move refresh test data', () => {
  after(() => {
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('refreshes remaining test stats after a report is deleted', () => {
    seedRun({
      reportID: 'report-pass',
      project: 'alpha',
      createdAt: '2026-12-20T10:00:00.000Z',
      outcome: 'expected',
      duration: 120,
    });
    seedRun({
      reportID: 'report-fail',
      project: 'alpha',
      createdAt: '2026-12-21T10:00:00.000Z',
      outcome: 'unexpected',
      duration: 240,
    });
    testDb.setFlakinessScore(TEST_ID, FILE_ID, 'alpha', 50);

    const before = testRow('alpha');
    assert.equal(before?.totalRuns, 2);
    assert.equal(before?.latestOutcome, 'unexpected');

    reportDb.onDeleted(['report-fail']);

    const afterDelete = testRow('alpha');
    assert.equal(afterDelete?.totalRuns, 1);
    assert.equal(afterDelete?.latestOutcome, 'expected');
    assert.equal(afterDelete?.flakinessScore, 0);
    assert.equal(testDb.getTestRunCount(TEST_ID, FILE_ID, 'alpha'), 1);
  });

  it('keeps quarantine and flakiness when a report moves, and subtracts the old histogram', () => {
    seedRun({
      reportID: 'report-move-pass',
      project: 'gamma',
      createdAt: '2026-12-18T10:00:00.000Z',
      outcome: 'expected',
      duration: 180,
    });
    seedRun({
      reportID: 'report-move-flaky',
      project: 'gamma',
      createdAt: '2026-12-19T10:00:00.000Z',
      outcome: 'flaky',
      duration: 220,
    });
    testDb.setQuarantineState(TEST_ID, FILE_ID, 'gamma', true, 'too flaky');
    testDb.refreshDerivedTestState(TEST_ID, FILE_ID, 'gamma');

    const beforeMove = testRow('gamma');
    assert.equal(beforeMove?.totalRuns, 2);
    assert.equal(beforeMove?.flakinessScore, 50);
    assert.equal(dayTotals('gamma', '2026-12-18')?.durationCount, 1);
    assert.equal(
      histogramTotal(histogramDecode(dayTotals('gamma', '2026-12-18')?.durationBuckets)),
      1
    );

    reportDb.updateMetadata(['report-move-pass', 'report-move-flaky'], { project: 'delta' });

    assert.equal(testRow('gamma'), undefined);
    const moved = testRow('delta');
    assert.equal(moved?.totalRuns, 2);
    assert.equal(moved?.latestOutcome, 'flaky');
    assert.equal(moved?.quarantined, 1);
    assert.equal(moved?.quarantineReason, 'too flaky');
    assert.equal(moved?.flakinessScore, 50);

    for (const day of ['2026-12-18', '2026-12-19']) {
      const oldProject = dayTotals('gamma', day);
      assert.equal(oldProject?.runs, 0);
      assert.equal(oldProject?.durationCount, 0);
      assert.equal(histogramTotal(histogramDecode(oldProject?.durationBuckets)), 0);

      const newProject = dayTotals('delta', day);
      assert.equal(newProject?.runs, 1);
      assert.equal(newProject?.durationCount, 1);
      assert.equal(histogramTotal(histogramDecode(newProject?.durationBuckets)), 1);
    }

    const oldAgg = dailyTotalsDb.getDurationAggregates('gamma');
    const newAgg = dailyTotalsDb.getDurationAggregates('delta');
    assert.equal(oldAgg.count, 0);
    assert.equal(newAgg.count, 2);
  });

  it('refreshes both projects when only some runs of a test move', () => {
    seedRun({
      reportID: 'report-keep',
      project: 'omega',
      createdAt: '2026-12-16T10:00:00.000Z',
      outcome: 'expected',
      duration: 90,
    });
    seedRun({
      reportID: 'report-shift',
      project: 'omega',
      createdAt: '2026-12-17T10:00:00.000Z',
      outcome: 'unexpected',
      duration: 300,
    });

    reportDb.updateMetadata(['report-shift'], { project: 'sigma' });

    const remaining = testRow('omega');
    assert.equal(remaining?.totalRuns, 1);
    assert.equal(remaining?.latestOutcome, 'expected');

    const moved = testRow('sigma');
    assert.equal(moved?.totalRuns, 1);
    assert.equal(moved?.latestOutcome, 'unexpected');
  });
});
