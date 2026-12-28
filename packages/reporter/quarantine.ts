import fs from 'node:fs/promises';
import path from 'node:path';
import { ReportServerClient } from './client.js';
import { DEFAULT_OPTIONS } from './config.js';
import type { PublicReporterOptions } from './types.js';

export type QuarantinedTest = {
  id: string;
  reason: string;
};

type ReporterListEntry = string | [string] | [string, unknown] | unknown;

export function isReporterEnabled(options: PublicReporterOptions | undefined): boolean {
  return options?.enabled !== false;
}

export function findQuarantineReporterOptions(
  reporters: ReporterListEntry[] | undefined
): PublicReporterOptions | undefined {
  if (!reporters) {
    return undefined;
  }

  for (const reporter of reporters) {
    if (!Array.isArray(reporter)) {
      continue;
    }
    const options = reporter.at(1) as PublicReporterOptions | undefined;
    if (!options || typeof options !== 'object') {
      continue;
    }
    // `enabled` defaults to true, so only an explicit `false` disables the reporter.
    if (isReporterEnabled(options) && options.skipQuarantinedTests) {
      return options;
    }
  }

  return undefined;
}

export function resolveQuarantineFilePath(options: PublicReporterOptions): string {
  return path.resolve(options.quarantineFilePath ?? DEFAULT_OPTIONS.quarantineFilePath);
}

export async function writeQuarantineFile(
  filePath: string,
  tests: QuarantinedTest[]
): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, JSON.stringify(tests, null, 2), 'utf-8');
}

export async function fetchAndStoreQuarantinedTests(
  options: PublicReporterOptions
): Promise<QuarantinedTest[]> {
  const client = new ReportServerClient({
    url: options.url,
    token: options.token,
    requestTimeout: options.requestTimeout,
  });
  const tests = await client.getQuarantinedTests(options.resultDetails?.project);
  const filePath = resolveQuarantineFilePath(options);
  await writeQuarantineFile(filePath, tests);
  return tests;
}

/**
 * Load the quarantine list before tests start. Fail open: log a warning and
 * write an empty list so a missing or unreachable server never aborts the run.
 */
export async function loadQuarantineListFailOpen(
  options: PublicReporterOptions
): Promise<QuarantinedTest[]> {
  try {
    const tests = await fetchAndStoreQuarantinedTests(options);
    console.debug(`[ReporterPlaywrightReportsServer] got ${tests.length} quarantined tests`);
    console.debug(
      `[ReporterPlaywrightReportsServer] quarantine file written to ${resolveQuarantineFilePath(options)}`
    );
    return tests;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      `[ReporterPlaywrightReportsServer] failed to load quarantined tests, running all tests: ${message}`
    );
    try {
      await writeQuarantineFile(resolveQuarantineFilePath(options), []);
    } catch (writeError) {
      console.error(
        `[ReporterPlaywrightReportsServer] failed to write quarantine file:`,
        writeError instanceof Error ? writeError.message : String(writeError)
      );
    }
    return [];
  }
}
