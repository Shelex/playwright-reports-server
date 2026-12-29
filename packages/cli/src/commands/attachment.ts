import { authHeadersForUrl, CliHttpError } from '../client.js';
import { resolveConfig } from '../config.js';
import { emitJson } from '../format.js';

const TEXT_CONTENT_TYPES = /^(text\/|application\/(json|xml|.*\+(json|xml))|.+\+text)/i;

interface AttachmentOpts {
  inline?: boolean;
}

/**
 * Resolve a server-relative path or absolute URL against the configured server.
 * Protocol-relative URLs (`//host/path`) are treated as absolute.
 */
export function resolveAttachmentUrl(input: string, server: string): string {
  if (/^https?:\/\//i.test(input) || input.startsWith('//')) {
    return new URL(input, server).toString();
  }
  return new URL(input.startsWith('/') ? input : `/${input}`, server).toString();
}

/**
 * Fetch an attachment (or any server-relative URL) with Bearer auth.
 *
 * Default emits `{ url, status, contentType, bytes }`
 * Server-relative paths (`/api/serve/...`) are resolved against the configured
 * server. Absolute URLs are used as-is. The API token is sent only when the
 * resolved URL has the same origin as the configured server.
 */
export async function runAttachment(input: string, opts: AttachmentOpts = {}): Promise<void> {
  if (!input) {
    throw new Error('Usage: pwrs-cli attachment <url|/api/serve/...> [--inline]');
  }
  const config = resolveConfig();
  const url = resolveAttachmentUrl(input, config.server);

  const headers = authHeadersForUrl(config, url);
  const method = opts.inline ? 'GET' : 'HEAD';
  const response = await fetch(url, { headers, method });
  const contentType = response.headers.get('content-type') ?? 'application/octet-stream';

  if (!response.ok) {
    const errText = opts.inline
      ? await response.text()
      : await fetch(url, { headers })
          .then((r) => r.text())
          .catch(() => '');
    throw new CliHttpError(response.status, errText, url);
  }

  if (!opts.inline) {
    const contentLength = response.headers.get('content-length');
    const bytes = contentLength ? Number.parseInt(contentLength, 10) : undefined;
    emitJson({
      url,
      status: response.status,
      contentType,
      bytes: Number.isFinite(bytes) ? bytes : undefined,
    });
    return;
  }

  const isText = TEXT_CONTENT_TYPES.test(contentType);
  if (isText) {
    const content = await response.text();
    emitJson({
      url,
      status: response.status,
      contentType,
      bytes: Buffer.byteLength(content, 'utf8'),
      encoding: 'utf8',
      content,
    });
    return;
  }
  const buffer = Buffer.from(await response.arrayBuffer());
  emitJson({
    url,
    status: response.status,
    contentType,
    bytes: buffer.byteLength,
    encoding: 'base64',
    content: buffer.toString('base64'),
  });
}
