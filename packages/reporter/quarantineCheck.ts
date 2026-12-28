import { test as base } from '@playwright/test';
import {
  fetchAndStoreQuarantinedTests,
  findQuarantineReporterOptions,
  type QuarantinedTest,
} from './quarantine.js';
import type { PublicReporterOptions } from './types.js';

let quarantineLoad: Promise<QuarantinedTest[]> | undefined;

async function loadQuarantinedTests(
  reporterOptions: PublicReporterOptions
): Promise<QuarantinedTest[]> {
  // Always fetch for this run so a leftover quarantine.json cannot skip the wrong tests,
  // and so the first tests do not depend on reporter onBegin (which Playwright does not await).
  try {
    return await fetchAndStoreQuarantinedTests(reporterOptions);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.warn(
      `[checkQuarantinedTests] Could not load quarantined tests, proceeding without skipping: ${message}`
    );
    return [];
  }
}

// biome-ignore lint/suspicious/noConfusingVoidType: `void` is the idiomatic type for a Playwright auto-fixture with no value
export const test = base.extend<{ checkQuarantine: void }>({
  checkQuarantine: [
    // biome-ignore lint/correctness/noEmptyPattern: need an object
    async ({}, use, testInfo) => {
      const reporterOptions = findQuarantineReporterOptions(testInfo.config.reporter as unknown[]);

      if (!reporterOptions) {
        return await use();
      }

      if (!quarantineLoad) {
        quarantineLoad = loadQuarantinedTests(reporterOptions);
      }
      const quarantined = await quarantineLoad;

      const quarantineRecord = quarantined.find((record) => record.id === testInfo.testId);

      if (quarantineRecord) {
        console.log(`[checkQuarantinedTests] Test ${testInfo.testId} is quarantined, skipping...`);
        testInfo.skip(true, quarantineRecord.reason);
      }

      return await use();
    },
    { auto: true },
  ],
});

export { expect } from '@playwright/test';
