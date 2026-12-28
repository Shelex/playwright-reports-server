import {
  isOpaqueMaskSentinel,
  isUrlMaskSentinel,
  type NotificationChannel,
  type NotificationsConfig,
  SECRET_MASK,
  type SlackChannelConfig,
  type WebhookChannelConfig,
} from '@playwright-reports/shared';

function maskUrl(url: string): string {
  if (!url) return SECRET_MASK;
  if (url.length <= 16) return SECRET_MASK;
  return `${url.slice(0, 14)}…${SECRET_MASK}`;
}

function maskOpaque(_value: string): string {
  return SECRET_MASK;
}

function maskHeaders(
  headers: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!headers) return undefined;
  const masked: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    masked[name] = maskOpaque(value);
  }
  return masked;
}

function restoreMaskedHeaders(
  incoming: Record<string, string> | undefined,
  stored: Record<string, string> | undefined
): Record<string, string> | undefined {
  if (!incoming) return undefined;
  const headers = { ...incoming };
  if (!stored) return headers;

  const claimed = new Set<string>();
  for (const [name, value] of Object.entries(headers)) {
    if (isOpaqueMaskSentinel(value) && stored[name] !== undefined) {
      headers[name] = stored[name];
      claimed.add(name);
    }
  }

  const leftoverStored = Object.keys(stored).filter(
    (name) => !(name in incoming) && !claimed.has(name)
  );
  const leftoverIncoming = Object.keys(headers).filter(
    (name) => isOpaqueMaskSentinel(headers[name]) && stored[name] === undefined
  );
  if (leftoverIncoming.length > 0 && leftoverIncoming.length === leftoverStored.length) {
    leftoverIncoming.forEach((name, index) => {
      headers[name] = stored[leftoverStored[index]];
    });
  }

  return headers;
}

function maskChannel(channel: NotificationChannel): NotificationChannel {
  if (channel.type === 'slack') {
    const config = channel.config as SlackChannelConfig;
    return {
      ...channel,
      config: { webhookUrl: maskUrl(config.webhookUrl) },
    };
  }
  const config = channel.config as WebhookChannelConfig;
  return {
    ...channel,
    config: {
      url: maskUrl(config.url),
      headers: maskHeaders(config.headers),
      secretHmacKey: config.secretHmacKey ? maskOpaque(config.secretHmacKey) : undefined,
    },
  };
}

export function maskNotifications(config: NotificationsConfig): NotificationsConfig {
  return {
    enabled: config.enabled,
    channels: config.channels.map(maskChannel),
  };
}

export function mergeWithStored(
  incoming: NotificationsConfig,
  stored: NotificationsConfig | undefined
): NotificationsConfig {
  if (!stored) return incoming;
  const storedById = new Map(stored.channels.map((c) => [c.id, c]));

  const channels = incoming.channels.map((channel) => {
    const prior = storedById.get(channel.id);
    if (!prior) return channel;

    if (channel.type === 'slack' && prior.type === 'slack') {
      const next = channel.config as SlackChannelConfig;
      const prev = prior.config as SlackChannelConfig;
      return {
        ...channel,
        config: {
          webhookUrl: isUrlMaskSentinel(next.webhookUrl) ? prev.webhookUrl : next.webhookUrl,
        },
      };
    }

    if (channel.type === 'webhook' && prior.type === 'webhook') {
      const next = channel.config as WebhookChannelConfig;
      const prev = prior.config as WebhookChannelConfig;
      return {
        ...channel,
        config: {
          url: isUrlMaskSentinel(next.url) ? prev.url : next.url,
          headers: restoreMaskedHeaders(next.headers, prev.headers),
          secretHmacKey:
            next.secretHmacKey && isOpaqueMaskSentinel(next.secretHmacKey)
              ? prev.secretHmacKey
              : next.secretHmacKey,
        },
      };
    }

    return channel;
  });

  return { enabled: incoming.enabled, channels };
}
