import type { FullConfig } from '@playwright/test';
import { findQuarantineReporterOptions, loadQuarantineListFailOpen } from './quarantine.js';

/**
 * Playwright awaits globalSetup before any test starts. Use this so the
 * quarantine list is on disk before the first test fixture runs.
 *
 * playwright.config.ts:
 *   globalSetup: '@shelex/playwright-reporter/quarantineSetup'
 */
async function quarantineSetup(config: FullConfig): Promise<void> {
  const options = findQuarantineReporterOptions(config.reporter as unknown[]);
  if (!options) {
    return;
  }
  await loadQuarantineListFailOpen(options);
}

export default quarantineSetup;
