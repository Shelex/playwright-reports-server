/**
 * Playwright HTML reports append a source snippet to `errors[].message`:
 *
 *   TypeError: Cannot read properties of undefined (reading 'x')
 *
 *     4 |   const boom = undefined.x;
 *   > 5 |   expect(1).toBe(1);
 *       |   ^
 *     6 | });
 *       at file.ts:4:56
 *
 * Classification and clustering must read the error itself. Surrounding
 * source often contains `expect(` or a locator that is not part of the failure.
 */

const CODE_FRAME_SOURCE_RE = /^\s*(?:>\s*)?\d+\s+\|/;
const CODE_FRAME_CARET_RE = /^\s*\|/;

export function stripPlaywrightCodeFrame(message: string): string {
  if (!message) return '';
  const kept: string[] = [];
  for (const line of message.split(/\r?\n/)) {
    if (CODE_FRAME_SOURCE_RE.test(line) || CODE_FRAME_CARET_RE.test(line)) continue;
    kept.push(line);
  }
  return kept.join('\n').trim();
}
