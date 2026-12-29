import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { LLMCircuitBreaker } from './circuitBreaker.js';
import { LLMProviderError } from './types/index.js';

const realNow = Date.now;

afterEach(() => {
  Date.now = realNow;
});

function openBreaker(breaker: LLMCircuitBreaker): void {
  for (let i = 0; i < 5; i++) {
    breaker.onFailure(new LLMProviderError('down', 'network'));
  }
}

describe('LLMCircuitBreaker half-open trial', () => {
  it('reopens when the trial fails with a non-transport error', () => {
    let now = 1_000_000;
    Date.now = () => now;
    const breaker = new LLMCircuitBreaker('primary');
    openBreaker(breaker);
    assert.equal(breaker.isBlocking(), true);

    now += 60_000;
    assert.equal(breaker.shouldAttempt(), true);
    assert.equal(breaker.getStatus().state, 'half-open');

    breaker.onFailure(new LLMProviderError('bad request', 'invalid_request', 400));
    assert.equal(breaker.getStatus().state, 'open');
    assert.equal(breaker.isBlocking(), true);

    now += 60_000;
    assert.equal(breaker.isBlocking(), false);
    assert.equal(breaker.shouldAttempt(), true);
  });

  it('still ignores a non-transport error while closed', () => {
    const breaker = new LLMCircuitBreaker('primary');
    breaker.onFailure(new LLMProviderError('bad request', 'invalid_request', 400));
    assert.equal(breaker.getStatus().state, 'closed');
    assert.equal(breaker.isBlocking(), false);
  });
});
