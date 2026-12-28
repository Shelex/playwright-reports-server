import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decideAutoQuarantine } from './auto-quarantine.js';

const base = {
  autoQuarantineEnabled: true,
  quarantined: false,
  quarantineFixedAt: null,
  score: 40,
  threshold: 5,
};

describe('decideAutoQuarantine', () => {
  it('quarantines a test over the threshold when it runs', () => {
    assert.equal(decideAutoQuarantine({ ...base, trigger: 'run' }), 'quarantine');
  });

  it('does not put back a removed quarantine on the next run', () => {
    assert.equal(
      decideAutoQuarantine({ ...base, quarantineFixedAt: '2026-12-01T00:00:00Z', trigger: 'run' }),
      'keep'
    );
  });

  it('re-applies a removed quarantine when the moved window still scores over the threshold', () => {
    assert.equal(
      decideAutoQuarantine({
        ...base,
        quarantineFixedAt: '2026-12-01T00:00:00Z',
        trigger: 'window',
      }),
      'quarantine'
    );
  });

  it('clears the removal marker once the score no longer requires quarantine', () => {
    assert.equal(
      decideAutoQuarantine({
        ...base,
        quarantineFixedAt: '2026-12-01T00:00:00Z',
        score: 0,
        trigger: 'window',
      }),
      'clear-fixed'
    );
  });

  it('leaves never-quarantined tests alone when only the window moved', () => {
    assert.equal(decideAutoQuarantine({ ...base, trigger: 'window' }), 'keep');
  });

  it('does nothing while auto-quarantine is off', () => {
    assert.equal(
      decideAutoQuarantine({ ...base, autoQuarantineEnabled: false, trigger: 'run' }),
      'keep'
    );
  });
});
