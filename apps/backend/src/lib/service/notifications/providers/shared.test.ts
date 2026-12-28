import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_RETRY_AFTER_MS, parseRetryAfterMs, postWithRetry } from './shared.js';

describe('parseRetryAfterMs', () => {
  it('reads delta seconds and caps long waits', () => {
    assert.equal(parseRetryAfterMs('2'), 2_000);
    assert.equal(parseRetryAfterMs('86400'), MAX_RETRY_AFTER_MS);
  });

  it('reads an HTTP date relative to now', () => {
    const now = Date.parse('2026-12-28T12:00:00Z');
    assert.equal(parseRetryAfterMs('Mon, 28 Dec 2026 12:00:05 GMT', now), 5_000);
    assert.equal(parseRetryAfterMs('Mon, 28 Dec 2026 11:00:00 GMT', now), undefined);
  });

  it('ignores missing or malformed values', () => {
    assert.equal(parseRetryAfterMs(null), undefined);
    assert.equal(parseRetryAfterMs('soon'), undefined);
    assert.equal(parseRetryAfterMs('0'), undefined);
  });
});

describe('postWithRetry', () => {
  it('retries a 429 response and succeeds on the next attempt', async () => {
    let calls = 0;
    const result = await postWithRetry('channel-429', async () => {
      calls += 1;
      if (calls === 1) {
        return new Response('slow down', { status: 429, headers: { 'Retry-After': '1' } });
      }
      return new Response('ok', { status: 200 });
    });
    assert.equal(result.ok, true);
    assert.equal(result.attempts, 2);
    assert.equal(calls, 2);
  });

  it('does not retry other 4xx responses', async () => {
    let calls = 0;
    const result = await postWithRetry('channel-400', async () => {
      calls += 1;
      return new Response('bad payload', { status: 400 });
    });
    assert.equal(result.ok, false);
    assert.equal(result.httpStatus, 400);
    assert.equal(calls, 1);
  });
});
