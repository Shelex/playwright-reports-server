import type { SiteWhiteLabelConfig } from '@playwright-reports/shared';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { withBase } from '../lib/url';

export const CONFIG_QUERY_KEY = ['config'];

// `GET /api/config` answers differently for anonymous and signed-in callers, so
// every cached copy is dropped whenever the session changes.
export async function refreshConfigAfterAuthChange(queryClient: QueryClient): Promise<void> {
  await queryClient.cancelQueries({ queryKey: CONFIG_QUERY_KEY });
  queryClient.removeQueries({ queryKey: CONFIG_QUERY_KEY });
  await queryClient.invalidateQueries({ queryKey: CONFIG_QUERY_KEY });
}

async function fetchConfig(): Promise<SiteWhiteLabelConfig> {
  const res = await fetch(withBase('/api/config'), {
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error('Failed to fetch config');
  }
  return res.json();
}

export function useConfig() {
  return useQuery<SiteWhiteLabelConfig>({
    queryKey: CONFIG_QUERY_KEY,
    queryFn: fetchConfig,
  });
}

export { fetchConfig };
