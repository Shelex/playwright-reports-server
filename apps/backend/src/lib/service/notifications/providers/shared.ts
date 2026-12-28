import {
  type ChannelTemplate,
  defaultEventTemplate,
  defaultScheduleTemplate,
  type NotificationChannel,
  type NotificationRule,
} from '@playwright-reports/shared';
import { recordFailure, recordSuccess } from '../circuitBreaker.js';
import type { DispatchResult } from './types.js';

const PER_ATTEMPT_TIMEOUT_MS = 5_000;
const BACKOFFS_MS = [1_000, 4_000];
/** Upper bound on how long a Retry-After header can hold up a delivery. */
export const MAX_RETRY_AFTER_MS = 60_000;

export function parseRetryAfterMs(header: string | null, now = Date.now()): number | undefined {
  if (!header) return undefined;
  const trimmed = header.trim();
  let ms: number | undefined;
  if (/^\d+$/.test(trimmed)) {
    ms = Number.parseInt(trimmed, 10) * 1000;
  } else {
    const date = Date.parse(trimmed);
    if (Number.isFinite(date)) ms = date - now;
  }
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(ms, MAX_RETRY_AFTER_MS);
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export function resolveTemplate(
  rule: NotificationRule,
  channel: NotificationChannel
): ChannelTemplate {
  if (rule.template) return rule.template;
  if (rule.kind === 'event') return defaultEventTemplate(channel.type, rule.condition);
  return defaultScheduleTemplate(channel.type, rule.condition);
}

interface AttemptResult {
  ok: boolean;
  status?: number;
  error: string;
  retryAfterMs?: number;
}

async function attempt(
  doFetch: (signal: AbortSignal) => Promise<Response>
): Promise<AttemptResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PER_ATTEMPT_TIMEOUT_MS);
  try {
    const response = await doFetch(controller.signal);
    if (response.ok) return { ok: true, status: response.status, error: '' };

    const text = await response.text().catch(() => '');
    const trimmed = text.slice(0, 200).trim() || `HTTP ${response.status}`;

    const retryAfterMs = parseRetryAfterMs(response.headers.get('Retry-After'));
    return { ok: false, status: response.status, error: trimmed, retryAfterMs };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? `Timed out after ${PER_ATTEMPT_TIMEOUT_MS}ms`
        : err instanceof Error
          ? err.message
          : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Retries on network, 429, and 5xx with backoff (honouring a capped Retry-After);
// other 4xx fails fast. Records circuit-breaker success/failure for the channel.
export async function postWithRetry(
  channelId: string,
  doFetch: (signal: AbortSignal) => Promise<Response>
): Promise<DispatchResult> {
  let attempts = 0;
  let lastError = '';
  let lastStatus: number | undefined;

  const totalAttempts = 1 + BACKOFFS_MS.length;
  for (let i = 0; i < totalAttempts; i++) {
    attempts = i + 1;
    const result = await attempt(doFetch);

    if (result.ok) {
      recordSuccess(channelId);
      return { ok: true, attempts, httpStatus: result.status };
    }

    lastError = result.error;
    lastStatus = result.status;

    if (result.status !== undefined && !isRetryableStatus(result.status)) {
      return { ok: false, attempts, httpStatus: lastStatus, error: lastError };
    }

    if (i === totalAttempts - 1) break;
    await sleep(result.retryAfterMs ?? BACKOFFS_MS[i]);
  }

  recordFailure(channelId);
  return { ok: false, attempts, httpStatus: lastStatus, error: lastError };
}
