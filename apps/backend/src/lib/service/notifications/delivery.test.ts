import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { NotificationChannel, NotificationRule } from '@playwright-reports/shared';

const dataFolder = fs.mkdtempSync(path.join(os.tmpdir(), 'pwrs-outbox-'));
process.env.DATA_FOLDER = dataFolder;

const { createDatabase, closeDatabase } = await import('../db/db.js');
const { getKysely } = await import('../db/kysely.js');
const { migrateToLatest } = await import('../db/migrations/index.js');
const { notificationOutboxDb } = await import('../db/notificationOutbox.sqlite.js');
const { configCache } = await import('../cache/config.js');
const { sweepOutbox } = await import('./delivery.js');

createDatabase();
await migrateToLatest(getKysely());

const channel: NotificationChannel = {
  id: 'channel-1',
  name: 'Hook',
  type: 'webhook',
  enabled: true,
  config: { url: 'http://127.0.0.1:9/hook' },
  rules: [],
};
const rule: NotificationRule = {
  id: 'rule-1',
  kind: 'event',
  event: 'report_uploaded',
  condition: 'always',
  enabled: true,
  projectFilter: { mode: 'all' },
};
channel.rules = [rule];

describe('notification outbox', () => {
  after(() => {
    closeDatabase();
    fs.rmSync(dataFolder, { recursive: true, force: true });
  });

  it('keeps a failed delivery and retries it on the next sweep', async () => {
    notificationOutboxDb.insert({
      id: 'delivery-1',
      channelId: channel.id,
      ruleId: rule.id,
      context: { reportId: 'report-1' },
      nextAttemptAt: Date.now() + 60_000,
      createdAt: Date.now(),
    });
    // A restart finds the row even though its in-flight grace has not elapsed.
    notificationOutboxDb.releaseAll(Date.now());

    configCache.config = { notifications: { enabled: true, channels: [channel] } } as never;
    let attempts = 0;
    let failing = true;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      attempts += 1;
      return new Response(failing ? 'unavailable' : 'ok', { status: failing ? 503 : 200 });
    }) as typeof fetch;

    try {
      await sweepOutbox(() => new Set(['reportId']));
      assert.equal(attempts, 3);
      assert.equal(notificationOutboxDb.count(), 1);

      failing = false;
      notificationOutboxDb.releaseAll(Date.now());
      await sweepOutbox(() => new Set(['reportId']));
      assert.equal(notificationOutboxDb.count(), 0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
