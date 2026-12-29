import type { ResolvedConfig } from './config.js';

export class CliHttpError extends Error {
  constructor(
    public status: number,
    public body: string,
    public url: string,
    public envelope?: { error?: string; data?: unknown }
  ) {
    super(`HTTP ${status} ${url}: ${body.slice(0, 200)}`);
    this.name = 'CliHttpError';
  }
}

export interface ApiEnvelope<T> {
  success: boolean;
  data?: T;
  error?: string;
}

const ENVELOPE_META_KEYS = new Set(['success', 'error']);

/**
 * Unwrap `{ success, data }` when `data` is the only payload. Keep the
 * envelope when siblings such as `total` sit next to `data` (`/api/tests`).
 */
export function unwrapApiPayload<T>(parsed: unknown): T {
  if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) {
    return parsed as T;
  }
  const record = parsed as Record<string, unknown>;
  const hasSiblingPayload = Object.keys(record).some(
    (key) => key !== 'data' && !ENVELOPE_META_KEYS.has(key)
  );
  if (hasSiblingPayload) {
    return parsed as T;
  }
  return record.data as T;
}

/**
 * Bearer auth for requests that target the configured server. Other origins
 * get no Authorization header so a caller-supplied URL cannot collect the token.
 */
export function authHeadersForUrl(config: ResolvedConfig, url: string): Record<string, string> {
  if (!config.token) return {};
  try {
    if (new URL(url).origin === new URL(config.server).origin) {
      return { Authorization: `Bearer ${config.token}` };
    }
  } catch {
    return {};
  }
  return {};
}

/**
 * Minimal HTTP client. Speaks the server's `{ success, data }` envelope and
 * unwraps it so callers get the inner payload. Bearer auth uses the same
 * API_TOKEN scheme that the reporter package uses.
 */
export async function apiGet<T>(
  config: ResolvedConfig,
  path: string,
  query: Record<string, string | number | undefined> = {}
): Promise<T> {
  const url = buildUrl(config.server, path, query);
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...authHeadersForUrl(config, url),
  };

  const response = await fetch(url, { headers });
  const text = await response.text();
  if (!response.ok) {
    throw new CliHttpError(response.status, text, url);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new CliHttpError(response.status, `Invalid JSON: ${text.slice(0, 200)}`, url);
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    'success' in parsed &&
    (parsed as ApiEnvelope<T>).success === false
  ) {
    throw new CliHttpError(
      response.status,
      (parsed as ApiEnvelope<T>).error ?? 'Request failed',
      url
    );
  }
  return unwrapApiPayload<T>(parsed);
}

function buildUrl(
  server: string,
  path: string,
  query: Record<string, string | number | undefined>
): string {
  const url = new URL(path.startsWith('/') ? path : `/${path}`, server);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined || v === '') continue;
    url.searchParams.set(k, String(v));
  }
  return url.toString();
}

async function apiSend<T>(
  method: 'POST' | 'PUT' | 'DELETE',
  config: ResolvedConfig,
  path: string,
  body: unknown
): Promise<T> {
  const url = buildUrl(config.server, path, {});
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...authHeadersForUrl(config, url),
  };

  const response = await fetch(url, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();

  let parsed: unknown;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    if (!response.ok) {
      throw new CliHttpError(response.status, `Invalid JSON: ${text.slice(0, 200)}`, url);
    }
    return undefined as T;
  }

  if (
    parsed &&
    typeof parsed === 'object' &&
    'success' in parsed &&
    (parsed as ApiEnvelope<T>).success === false
  ) {
    const env = parsed as ApiEnvelope<T> & { data?: unknown };
    throw new CliHttpError(response.status, env.error ?? 'Request failed', url, {
      error: env.error,
      data: env.data,
    });
  }
  if (!response.ok) {
    throw new CliHttpError(response.status, text, url);
  }
  return unwrapApiPayload<T>(parsed);
}

export function apiPost<T>(config: ResolvedConfig, path: string, body: unknown): Promise<T> {
  return apiSend<T>('POST', config, path, body);
}

export function apiPut<T>(config: ResolvedConfig, path: string, body: unknown): Promise<T> {
  return apiSend<T>('PUT', config, path, body);
}

export function apiDelete<T>(config: ResolvedConfig, path: string, body?: unknown): Promise<T> {
  return apiSend<T>('DELETE', config, path, body);
}
