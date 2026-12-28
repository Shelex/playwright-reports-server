const PASS_OUTCOMES = new Set(['expected', 'passed']);
const SKIP_OUTCOMES = new Set(['skipped']);

export function isPassOutcome(outcome: string, strict: boolean): boolean {
  if (PASS_OUTCOMES.has(outcome)) return true;
  return !strict && outcome === 'flaky';
}

export function isExecutedOutcome(outcome: string): boolean {
  return !SKIP_OUTCOMES.has(outcome);
}

/** Pass rate over executed runs. Non-strict counts a retry pass as passed. */
export function passRateFromCounts(
  expected: number,
  unexpected: number,
  flaky: number,
  strict: boolean
): number {
  const executed = expected + unexpected + flaky;
  if (executed <= 0) return 0;
  const passed = strict ? expected : expected + flaky;
  return (passed / executed) * 100;
}

export function passRateFromOutcomes(outcomes: string[], strict: boolean): number {
  let executed = 0;
  let passed = 0;
  for (const outcome of outcomes) {
    if (!isExecutedOutcome(outcome)) continue;
    executed++;
    if (isPassOutcome(outcome, strict)) passed++;
  }
  return executed === 0 ? 0 : (passed / executed) * 100;
}

export function passedOutcomeSql(strict: boolean, alias = ''): string {
  const col = alias ? `${alias}.outcome` : 'outcome';
  return strict ? `${col} IN ('expected', 'passed')` : `${col} IN ('expected', 'passed', 'flaky')`;
}
