import { randomUUID } from 'node:crypto';
import type { NotificationChannel, NotificationRule } from '@playwright-reports/shared';
import { configCache } from '../cache/config.js';
import { type NotificationOutboxEntry, notificationOutboxDb } from '../db/index.js';
import { dispatchOne, writeLog } from './dispatch-helpers.js';
import type { DispatchResult } from './providers/types.js';

/** Delivery rounds per notification, each round already retrying internally. */
export const MAX_DELIVERY_ROUNDS = 4;
/** A send that has not settled by then is assumed interrupted and may be retried. */
const IN_FLIGHT_GRACE_MS = 2 * 60 * 1000;
const ROUND_BACKOFF_MS = [30_000, 2 * 60_000, 10 * 60_000];
const MAX_OUTBOX_AGE_MS = 24 * 60 * 60 * 1000;
const SWEEP_INTERVAL_MS = 30_000;
const SWEEP_BATCH = 50;

function isFinal(result: DispatchResult): boolean {
  if (result.ok || result.skipReason) return true;
  // Other 4xx responses will not change on retry.
  return (
    result.httpStatus !== undefined &&
    result.httpStatus >= 400 &&
    result.httpStatus < 500 &&
    result.httpStatus !== 429
  );
}

/**
 * Sends a live notification with its retry state kept in SQLite. The outbox row
 * is written before the first attempt and removed once the delivery settles, so
 * a restart mid-send resumes the delivery instead of dropping it.
 */
export async function deliverLive(
  channel: NotificationChannel,
  rule: NotificationRule,
  context: Record<string, unknown>,
  allowlist: ReadonlySet<string>
): Promise<DispatchResult> {
  const id = randomUUID();
  const now = Date.now();
  let persisted = true;
  try {
    notificationOutboxDb.insert({
      id,
      channelId: channel.id,
      ruleId: rule.id,
      context,
      nextAttemptAt: now + IN_FLIGHT_GRACE_MS,
      createdAt: now,
    });
  } catch (err) {
    persisted = false;
    console.warn(
      `[notifications] could not persist delivery ${channel.id}/${rule.id}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }

  const result = await dispatchOne(channel, rule, context, allowlist);
  if (persisted) settle(id, 1, result);
  return result;
}

function settle(id: string, rounds: number, result: DispatchResult): void {
  try {
    if (isFinal(result) || rounds >= MAX_DELIVERY_ROUNDS) {
      notificationOutboxDb.delete(id);
      return;
    }
    const backoff = ROUND_BACKOFF_MS[Math.min(rounds - 1, ROUND_BACKOFF_MS.length - 1)];
    notificationOutboxDb.reschedule(id, rounds, Date.now() + backoff);
  } catch (err) {
    console.warn(
      `[notifications] could not update outbox entry ${id}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
  }
}

function resolveTarget(
  entry: NotificationOutboxEntry
): { channel: NotificationChannel; rule: NotificationRule } | null {
  const config = configCache.config?.notifications;
  if (!config?.enabled) return null;
  const channel = config.channels.find((c) => c.id === entry.channelId);
  if (!channel?.enabled) return null;
  const rule = channel.rules.find((r) => r.id === entry.ruleId);
  if (!rule || rule.enabled === false) return null;
  return { channel, rule };
}

async function retryEntry(
  entry: NotificationOutboxEntry,
  allowlistFor: (rule: NotificationRule) => ReadonlySet<string>
): Promise<void> {
  if (Date.now() - entry.createdAt > MAX_OUTBOX_AGE_MS) {
    notificationOutboxDb.delete(entry.id);
    return;
  }

  const target = resolveTarget(entry);
  if (!target) {
    // The channel or rule was removed or disabled since the delivery was queued.
    notificationOutboxDb.delete(entry.id);
    return;
  }

  // Claim the row for this round so an overlapping sweep does not send it twice.
  notificationOutboxDb.reschedule(entry.id, entry.attempts, Date.now() + IN_FLIGHT_GRACE_MS);

  const result = await dispatchOne(
    target.channel,
    target.rule,
    entry.context,
    allowlistFor(target.rule)
  );
  writeLog(target.channel, target.rule, result, 'live');
  settle(entry.id, entry.attempts + 1, result);

  if (!result.ok && !result.skipReason) {
    console.warn(
      `[notifications] retry ${entry.attempts + 1}/${MAX_DELIVERY_ROUNDS} for channel "${
        target.channel.name
      }" rule ${target.rule.id} failed: ${result.error ?? 'unknown error'}`
    );
  }
}

/** Retries every due outbox entry once. Returns how many entries were handled. */
export async function sweepOutbox(
  allowlistFor: (rule: NotificationRule) => ReadonlySet<string>
): Promise<number> {
  let handled = 0;
  for (;;) {
    const due = notificationOutboxDb.listDue(Date.now(), SWEEP_BATCH);
    if (due.length === 0) return handled;
    for (const entry of due) {
      try {
        await retryEntry(entry, allowlistFor);
      } catch (err) {
        console.error(
          `[notifications] outbox retry failed for ${entry.id}: ${
            err instanceof Error ? err.message : String(err)
          }`
        );
        // Push it back so a persistently failing entry cannot spin the sweep.
        notificationOutboxDb.reschedule(
          entry.id,
          entry.attempts + 1,
          Date.now() + IN_FLIGHT_GRACE_MS
        );
        if (entry.attempts + 1 >= MAX_DELIVERY_ROUNDS) notificationOutboxDb.delete(entry.id);
      }
      handled += 1;
    }
  }
}

class NotificationOutboxWorker {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  public start(allowlistFor: (rule: NotificationRule) => ReadonlySet<string>): void {
    if (this.timer) return;
    // Nothing is mid-send after a start, so rows still waiting out their
    // in-flight grace are deliveries interrupted by the previous process.
    notificationOutboxDb.releaseAll(Date.now());
    const pending = notificationOutboxDb.count();
    if (pending > 0) {
      console.log(`[notifications] ${pending} pending delivery(ies) from the previous run`);
    }
    const tick = () => {
      if (this.running) return;
      this.running = true;
      sweepOutbox(allowlistFor)
        .catch((err) => console.error('[notifications] outbox sweep failed:', err))
        .finally(() => {
          this.running = false;
        });
    };
    tick();
    this.timer = setInterval(tick, SWEEP_INTERVAL_MS);
    this.timer.unref();
  }

  public stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

export const notificationOutboxWorker = new NotificationOutboxWorker();
