import { dailyTotalsDb } from '../dailyTotals.sqlite.js';
import * as testQueries from '../queries/testAnalytics.js';
import { singletonOf } from '../singleton.js';
import { TestDbBase, type TestRunRow } from './shared.js';

export class TestAnalyticsDatabase extends TestDbBase {
  public getDurationAggregates(
    project: string | undefined,
    from?: string,
    to?: string
  ): { avgDuration: number; p95Duration: number; count: number } {
    return dailyTotalsDb.getDurationAggregates(project, from, to);
  }
  public getSlowCountsByReport(
    project: string | undefined,
    from: string | undefined,
    to: string | undefined,
    threshold: number
  ): Map<string, number> {
    return testQueries.getSlowCountsByReport(this.db, project, from, to, threshold);
  }
  public getFlakySummaryInWindow(
    project: string | undefined,
    from: string,
    to: string,
    warningThreshold: number,
    failedOnly = false
  ): { total: number; flakyCount: number } {
    return testQueries.getFlakySummaryInWindow(
      this.db,
      project,
      from,
      to,
      warningThreshold,
      failedOnly
    );
  }
  public getFailedTestRunsInWindow(
    project: string | undefined,
    from: string,
    to: string,
    reportId?: string
  ): TestRunRow[] {
    return testQueries.getFailedTestRunsInWindow(this.db, project, from, to, reportId);
  }
  public getTopFailingTestsInWindow(
    project: string | undefined,
    from: string,
    to: string,
    limit: number
  ): Array<{
    testId: string;
    fileId: string;
    project: string;
    title: string;
    failureCount: number;
  }> {
    return testQueries.getTopFailingTestsInWindow(this.db, project, from, to, limit);
  }
  public getFlakiestTestsInWindow(
    project: string | undefined,
    from: string,
    to: string,
    limit: number,
    minScore: number
  ): Array<{
    testId: string;
    fileId: string;
    project: string;
    title: string;
    flakinessScore: number;
  }> {
    return testQueries.getFlakiestTestsInWindow(this.db, project, from, to, limit, minScore);
  }

  public getCategoryConsensus(
    signature: string
  ): { category: string; share: number; total: number } | null {
    if (!signature) return null;
    const compiled = this.k
      .selectFrom('test_runs')
      .select((eb) => ['failure_category as category', eb.fn.countAll<number>().as('count')])
      .where('error_signature', '=', signature)
      .where('failure_category', 'is not', null)
      .where('failure_category', '!=', 'unknown')
      .groupBy('failure_category')
      .orderBy('count', 'desc')
      .limit(5)
      .compile();
    const rows = this.db.prepare(compiled.sql).all(...compiled.parameters) as Array<{
      category: string;
      count: number;
    }>;
    if (rows.length === 0) return null;
    const total = rows.reduce((sum, r) => sum + r.count, 0);
    const top = rows[0];
    return { category: top.category, share: top.count / total, total };
  }

  public getFailureHistory(
    testId: string,
    fileId: string,
    errorSignature: string,
    excludeReportId: string,
    before?: string
  ): {
    priorOccurrenceCount: number;
    firstOccurrence: {
      reportId: string;
      createdAt: string;
      displayNumber: number | null;
      title: string | null;
    } | null;
    tracesOccurrence: {
      reportId: string;
      createdAt: string;
      displayNumber: number | null;
      title: string | null;
    } | null;
  } {
    if (!errorSignature) {
      return { priorOccurrenceCount: 0, firstOccurrence: null, tracesOccurrence: null };
    }
    const current = this.db
      .prepare(
        `SELECT createdAt FROM test_runs WHERE testId = ? AND fileId = ? AND reportId = ? LIMIT 1`
      )
      .get(testId, fileId, excludeReportId) as { createdAt: string } | undefined;
    const cutoff = before ?? current?.createdAt ?? new Date().toISOString();

    const countRow = this.db
      .prepare(
        `SELECT COUNT(*) AS c FROM test_runs
          WHERE testId = ? AND fileId = ? AND error_signature = ? AND createdAt < ?`
      )
      .get(testId, fileId, errorSignature, cutoff) as { c: number };

    const firstRow = this.db
      .prepare(
        `SELECT tr.reportId, tr.createdAt, r.displayNumber, r.title
           FROM test_runs tr
           JOIN reports r ON r.reportID = tr.reportId
          WHERE tr.testId = ? AND tr.fileId = ? AND tr.error_signature = ? AND tr.createdAt <= ?
          ORDER BY tr.createdAt ASC
          LIMIT 1`
      )
      .get(testId, fileId, errorSignature, cutoff) as
      | { reportId: string; createdAt: string; displayNumber: number | null; title: string | null }
      | undefined;

    const firstHasTraces = firstRow
      ? Boolean(
          this.db
            .prepare(
              `SELECT 1 AS ok
                 FROM test_runs tr
                 JOIN reports r ON r.reportID = tr.reportId
                WHERE tr.testId = ? AND tr.fileId = ? AND tr.reportId = ?
                  AND tr.has_trace = 1
                  AND r.artifactsMissingAt IS NULL AND r.tracesDeletedAt IS NULL
                LIMIT 1`
            )
            .get(testId, fileId, firstRow.reportId)
        )
      : false;

    const tracesRow =
      firstRow && !firstHasTraces
        ? (this.db
            .prepare(
              `SELECT tr.reportId, tr.createdAt, r.displayNumber, r.title
                 FROM test_runs tr
                 JOIN reports r ON r.reportID = tr.reportId
                WHERE tr.testId = ? AND tr.fileId = ? AND tr.error_signature = ? AND tr.createdAt <= ?
                  AND r.artifactsMissingAt IS NULL
                  AND tr.has_trace = 1
                  AND r.tracesDeletedAt IS NULL
                ORDER BY tr.createdAt DESC
                LIMIT 1`
            )
            .get(testId, fileId, errorSignature, cutoff) as
            | {
                reportId: string;
                createdAt: string;
                displayNumber: number | null;
                title: string | null;
              }
            | undefined)
        : undefined;

    return {
      priorOccurrenceCount: countRow?.c ?? 0,
      firstOccurrence: firstRow ?? null,
      tracesOccurrence: tracesRow && tracesRow.reportId !== firstRow?.reportId ? tracesRow : null,
    };
  }

  public getFailureCategoryCounts(
    project?: string
  ): Array<{ category: string; occurrences: number }> {
    let q = this.k
      .selectFrom('test_runs')
      .select((eb) => ['failure_category as category', eb.fn.countAll<number>().as('occurrences')])
      .where('failure_category', 'is not', null)
      .groupBy('failure_category')
      .orderBy('occurrences', 'desc');
    if (project) q = q.where('project', '=', project);
    const compiled = q.compile();
    return this.db.prepare(compiled.sql).all(...compiled.parameters) as Array<{
      category: string;
      occurrences: number;
    }>;
  }

  public getFailedTestsWithoutAnalysis(): Array<{
    testId: string;
    fileId: string;
    project: string;
    reportId: string;
  }> {
    // NOT EXISTS subquery doesn't compose cleanly into Kysely's builder.
    // Raw SQL fragment is clearer here.
    return this.db
      .prepare(
        `SELECT testId, fileId, project, reportId FROM (
           SELECT t.testId AS testId, t.fileId AS fileId, t.project AS project, tr.reportId AS reportId,
             ROW_NUMBER() OVER (
               PARTITION BY t.testId, t.fileId, t.project
               ORDER BY tr.createdAt DESC, tr.reportId DESC
             ) AS rn
           FROM test_runs tr
           JOIN tests t ON tr.testId = t.testId AND tr.fileId = t.fileId AND tr.project = t.project
           WHERE tr.failure_details IS NOT NULL
             AND NOT EXISTS (
               SELECT 1 FROM test_llm_analyses tla
               WHERE tla.testId = tr.testId AND tla.fileId = tr.fileId AND tla.project = tr.project
             )
             AND NOT EXISTS (
               SELECT 1 FROM llm_tasks lt
               WHERE lt.type = 'test_analysis'
                 AND lt.parentTaskId IS NULL
                 AND lt.testId = tr.testId
                 AND lt.fileId = tr.fileId
                 AND lt.project = tr.project
                 AND lt.status IN ('queued', 'processing')
             )
         ) ranked
         WHERE rn = 1`
      )
      .all() as Array<{ testId: string; fileId: string; project: string; reportId: string }>;
  }
}

export const testAnalyticsDb = singletonOf('testAnalytics', () => new TestAnalyticsDatabase());
