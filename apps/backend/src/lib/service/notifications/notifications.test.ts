import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type NotificationsConfig, SECRET_MASK } from '@playwright-reports/shared';
import { NotificationsConfigSchema } from '../../schemas/index.js';
import { mergeWebhookHeaders } from './providers/webhook.js';
import { maskNotifications, mergeWithStored } from './secrets.js';

const channelId = '11111111-1111-4111-8111-111111111111';

function webhookConfig(
  overrides?: Partial<NotificationsConfig['channels'][number]>
): NotificationsConfig {
  return {
    enabled: true,
    channels: [
      {
        id: channelId,
        name: 'Hook',
        type: 'webhook',
        enabled: true,
        config: {
          url: 'https://example.com/notify',
          headers: { Authorization: 'Bearer secret-token', 'X-Auth-Key': 'plain-key' },
          secretHmacKey: 'super-secret',
        },
        rules: [],
        ...overrides,
      },
    ],
  };
}

describe('notification secrets', () => {
  it('masks every custom header value', () => {
    const masked = maskNotifications(webhookConfig());
    const headers = (masked.channels[0].config as { headers?: Record<string, string> }).headers;
    assert.equal(headers?.Authorization, SECRET_MASK);
    assert.equal(headers?.['X-Auth-Key'], SECRET_MASK);
    assert.equal(
      (masked.channels[0].config as { secretHmacKey?: string }).secretHmacKey,
      SECRET_MASK
    );
  });

  it('accepts a masked HMAC key and restores the stored secret', () => {
    const stored = webhookConfig();
    const incoming = maskNotifications(stored);
    const parsed = NotificationsConfigSchema.safeParse(incoming);
    assert.equal(parsed.success, true);
    const merged = mergeWithStored(incoming, stored);
    assert.equal(
      (merged.channels[0].config as { secretHmacKey?: string }).secretHmacKey,
      'super-secret'
    );
  });

  it('restores a renamed stored header from the leftover masked value', () => {
    const stored = webhookConfig();
    const incoming: NotificationsConfig = {
      enabled: true,
      channels: [
        {
          id: channelId,
          name: 'Hook',
          type: 'webhook',
          enabled: true,
          config: {
            url: 'https://example.com/notify',
            headers: { 'X-Api-Auth': SECRET_MASK, 'X-Auth-Key': SECRET_MASK },
            secretHmacKey: SECRET_MASK,
          },
          rules: [],
        },
      ],
    };
    const merged = mergeWithStored(incoming, stored);
    const headers = (merged.channels[0].config as { headers?: Record<string, string> }).headers;
    assert.equal(headers?.['X-Api-Auth'], 'Bearer secret-token');
    assert.equal(headers?.['X-Auth-Key'], 'plain-key');
  });
});

describe('notification schema', () => {
  it('accepts regression event conditions', () => {
    const parsed = NotificationsConfigSchema.safeParse({
      enabled: true,
      channels: [
        {
          id: channelId,
          name: 'Hook',
          type: 'webhook',
          enabled: true,
          config: { url: 'https://example.com/notify' },
          rules: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              kind: 'event',
              event: 'report_uploaded',
              condition: 'new_regressions',
              projectFilter: { mode: 'all' },
            },
          ],
        },
      ],
    });
    assert.equal(parsed.success, true);
  });

  it('rejects out-of-range cron values', () => {
    const parsed = NotificationsConfigSchema.safeParse({
      enabled: true,
      channels: [
        {
          id: channelId,
          name: 'Hook',
          type: 'webhook',
          enabled: true,
          config: { url: 'https://example.com/notify' },
          rules: [
            {
              id: '22222222-2222-4222-8222-222222222222',
              kind: 'schedule',
              cadence: { cron: '99 99 * * *' },
              sendAt: '09:00',
              window: 'last_24h',
              condition: 'always',
              projectFilter: { mode: 'all' },
            },
          ],
        },
      ],
    });
    assert.equal(parsed.success, false);
  });
});

describe('webhook headers', () => {
  it('lets a lowercase content-type replace the default', () => {
    const headers = mergeWebhookHeaders({ 'content-type': 'text/plain' });
    assert.equal(headers['content-type'], 'text/plain');
    assert.equal(headers['Content-Type'], undefined);
  });
});
