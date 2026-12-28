import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { afterEach, describe, it } from 'node:test';
import { uploadResult } from './resultUpload.js';

const realFetch = globalThis.fetch;

function bodyStream(content: string): PassThrough {
  const stream = new PassThrough();
  stream.end(content);
  return stream;
}

describe('uploadResult with a presigned URL', () => {
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('fails when storage rejects the upload', async () => {
    globalThis.fetch = (async () =>
      new Response('<Error><Code>BadDigest</Code></Error>', { status: 400 })) as typeof fetch;

    await assert.rejects(
      uploadResult('rejected.zip', bodyStream('blob-bytes'), {
        presignedUrl: 'http://storage.invalid/rejected.zip',
        contentLength: '10',
      }),
      /HTTP 400.*BadDigest/s
    );
  });

  it('succeeds when storage accepts the upload', async () => {
    let received = '';
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      const body = init?.body as ReadableStream<Uint8Array>;
      received = await new Response(body).text();
      return new Response(null, { status: 200 });
    }) as typeof fetch;

    await uploadResult('accepted.zip', bodyStream('blob-bytes'), {
      presignedUrl: 'http://storage.invalid/accepted.zip',
      contentLength: '10',
    });
    assert.equal(received, 'blob-bytes');
  });
});
