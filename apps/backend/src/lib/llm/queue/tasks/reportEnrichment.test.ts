import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildRunContextFromReport } from './reportEnrichment.js';

describe('buildRunContextFromReport', () => {
  it('reads git, CI, version, and workers from report metadata', () => {
    const context = buildRunContextFromReport({
      createdAt: '2026-12-01T00:00:00.000Z',
      metadata: {
        gitCommit: { shortHash: 'abc1234', branch: 'main', subject: 'fix login' },
        ci: { buildHref: 'https://ci.example/1', commitHash: 'abc1234' },
        playwrightVersion: '1.57.0',
        actualWorkers: 4,
      },
    });

    assert.deepEqual(context, {
      gitCommit: {
        hash: undefined,
        shortHash: 'abc1234',
        branch: 'main',
        subject: 'fix login',
      },
      ci: {
        buildHref: 'https://ci.example/1',
        commitHref: undefined,
        commitHash: 'abc1234',
      },
      playwrightVersion: '1.57.0',
      actualWorkers: 4,
      createdAt: '2026-12-01T00:00:00.000Z',
    });
  });
});
