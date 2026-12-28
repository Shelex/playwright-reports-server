import type { ServerConfig } from '@playwright-reports/shared';

import { CONFIG_QUERY_KEY, useConfig } from './useConfig';

// Same cache entry as `useConfig`: both read `GET /api/config`, so one
// invalidation refreshes every settings view.
export const SERVER_CONFIG_KEY = CONFIG_QUERY_KEY;

export function useServerConfig() {
  const query = useConfig();
  return { ...query, data: query.data as ServerConfig | undefined };
}
