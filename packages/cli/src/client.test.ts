import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { authHeadersForUrl, unwrapApiPayload } from './client.js';
import { resolveAttachmentUrl } from './commands/attachment.js';

describe('unwrapApiPayload', () => {
  it('unwraps a plain { success, data } envelope', () => {
    assert.deepEqual(unwrapApiPayload({ success: true, data: [{ id: 1 }] }), [{ id: 1 }]);
  });

  it('keeps sibling total from /api/tests', () => {
    const payload = {
      success: true,
      data: [{ testId: 'a' }],
      total: 2216,
      reportRefs: {},
    };
    assert.deepEqual(unwrapApiPayload(payload), payload);
  });

  it('returns non-envelope payloads as-is', () => {
    assert.deepEqual(unwrapApiPayload({ reports: [], total: 3 }), { reports: [], total: 3 });
  });
});

describe('authHeadersForUrl', () => {
  const config = { server: 'https://reports.example.com', token: 'secret-token' };

  it('attaches the token for the configured origin', () => {
    assert.deepEqual(authHeadersForUrl(config, 'https://reports.example.com/api/serve/x'), {
      Authorization: 'Bearer secret-token',
    });
  });

  it('omits the token for a different host', () => {
    assert.deepEqual(authHeadersForUrl(config, 'https://evil.example/steal'), {});
  });

  it('omits the token when the scheme or port differs', () => {
    assert.deepEqual(authHeadersForUrl(config, 'http://reports.example.com/x'), {});
    assert.deepEqual(
      authHeadersForUrl(
        { server: 'http://127.0.0.1:3001', token: 'secret-token' },
        'http://127.0.0.1:9/x'
      ),
      {}
    );
  });
});

describe('resolveAttachmentUrl', () => {
  it('resolves server-relative paths against the configured server', () => {
    assert.equal(
      resolveAttachmentUrl('/api/serve/r/data/a.png', 'https://reports.example.com'),
      'https://reports.example.com/api/serve/r/data/a.png'
    );
  });

  it('keeps an absolute foreign URL', () => {
    assert.equal(
      resolveAttachmentUrl('https://cdn.example/file.png', 'https://reports.example.com'),
      'https://cdn.example/file.png'
    );
  });
});
