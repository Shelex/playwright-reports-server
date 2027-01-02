import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';

const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-code-frame-'));
process.env.DATA_FOLDER = dataFolder;

const { stripPlaywrightCodeFrame } = await import('./code-frame.js');
const { extractLocator } = await import('./failure-clustering/extractors/locator.js');
const { keysFor } = await import('./failure-clustering/keys.js');
const { detectFailureCategory } = await import('./service/test-management/failure-classifier.js');
const { closeDatabase } = await import('./service/db/db.js');

const TYPE_ERROR_NEAR_EXPECT = `TypeError: Cannot read properties of undefined (reading 'x')

  2 |
  3 | test('type error near expect', async () => {
> 4 |   const boom = (undefined as unknown as { x: string }).x;
    |                                                        ^
  5 |   void boom;
  6 |   expect(1).toBe(1);
  7 | });
    at /tmp/failures.spec.ts:4:56`;

const TIMEOUT_NEAR_EXPECT = `TimeoutError: page.waitForSelector: Timeout 400ms exceeded.
Call log:
  - waiting for locator('#missing-timeout-target') to be visible

   9 | test('timeout near expect', async ({ page }) => {
  10 |   await page.setContent('<div>hello</div>');
> 11 |   await page.waitForSelector('#missing-timeout-target', { timeout: 400 });
     |              ^
  12 |   await expect(page.getByRole('button', { name: 'Missing' })).toBeVisible();
  13 | });
    at /tmp/failures.spec.ts:11:14`;

const TYPE_ERROR_WITH_FRAME_LOCATOR = `TypeError: Cannot read properties of undefined (reading 'name')

  16 |   await page.setContent('<button data-testid="shared-frame-locator">Go</button>');
  17 |   const value = undefined as unknown as { name: string };
> 18 |   void value.name.length;
     |              ^
  19 |   await page.getByTestId('shared-frame-locator').click({ timeout: 100 });
  20 | });
    at /tmp/unrelated-a.spec.ts:18:14`;

const REAL_ASSERTION = `Error: expect(received).toBe(expected) // Object.is equality

Expected: 2
Received: 1

  41 |
  42 | test('real assertion', async () => {
> 43 |   expect(1).toBe(2);
     |             ^
  44 | });
    at /tmp/failures.spec.ts:43:13`;

const LOCATOR_TIMEOUT = `TimeoutError: locator.click: Timeout 400ms exceeded.
Call log:
  - waiting for getByRole('button', { name: 'Submit' })

  45 | test('locator timeout', async ({ page }) => {
  46 |   await page.setContent('<div>hello</div>');
> 47 |   await page.getByRole('button', { name: 'Submit' }).click({ timeout: 400 });
     |                                                      ^
  48 | });
    at /tmp/failures.spec.ts:47:54`;

describe('stripPlaywrightCodeFrame', () => {
  after(() => {
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('keeps the error and call log and drops the source snippet', () => {
    const stripped = stripPlaywrightCodeFrame(TIMEOUT_NEAR_EXPECT);
    assert.match(stripped, /^TimeoutError: page\.waitForSelector/);
    assert.match(stripped, /waiting for locator\('#missing-timeout-target'\)/);
    assert.doesNotMatch(stripped, /expect\(/);
    assert.doesNotMatch(stripped, /> 11 \|/);
  });
});

describe('detectFailureCategory ignores the code frame', () => {
  it('labels a TypeError next to expect() as a JavaScript error', () => {
    assert.equal(detectFailureCategory(TYPE_ERROR_NEAR_EXPECT), 'javascript_error');
  });

  it('labels a TimeoutError next to expect() as a timeout', () => {
    assert.equal(detectFailureCategory(TIMEOUT_NEAR_EXPECT), 'timeout');
  });

  it('still labels a real expect() failure as an assertion error', () => {
    assert.equal(detectFailureCategory(REAL_ASSERTION), 'assertion_error');
  });
});

describe('extractLocator ignores the code frame', () => {
  it('does not take a locator that appears only in surrounding source', () => {
    assert.equal(extractLocator(TYPE_ERROR_WITH_FRAME_LOCATOR), undefined);
  });

  it('still reads the locator from the call log', () => {
    assert.equal(extractLocator(LOCATOR_TIMEOUT), "getByRole('button', { name: 'Submit' })");
  });

  it('does not cluster unrelated failures on a shared code-frame locator', () => {
    const keys = keysFor(
      {
        message: TYPE_ERROR_WITH_FRAME_LOCATOR,
        filePath: 'unrelated-a.spec.ts',
        stackTrace: '    at /tmp/unrelated-a.spec.ts:18:14',
      },
      { scope: 'local', errorClass: 'other' }
    );
    assert.equal(
      keys.some((key) => key.startsWith('loc:')),
      false
    );
  });
});
