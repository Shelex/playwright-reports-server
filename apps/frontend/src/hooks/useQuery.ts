import { type UseQueryOptions, useQuery as useTanStackQuery } from '@tanstack/react-query';

import { ApiError, extractResponseError } from '../lib/api';
import { withBase } from '../lib/url';
import { authHeadersForSession, useAuth } from './useAuth';

const UNAUTHORIZED_ERROR = 'Unauthorized';
const FORBIDDEN_ERROR = 'Forbidden';

const useQuery = <TData, TQueryFnData = TData>(
  path: string,
  options?: Omit<UseQueryOptions<TQueryFnData, Error, TData>, 'queryKey' | 'queryFn'> & {
    dependencies?: unknown[];
    queryKey?: readonly unknown[];
    method?: string;
    body?: BodyInit | null;
  }
) => {
  const session = useAuth();

  const authed = session.status === 'authenticated';
  const enabled = options?.enabled === undefined ? authed : options.enabled && authed;

  return useTanStackQuery<TQueryFnData, Error, TData>({
    queryKey: options?.queryKey ?? [path, ...(options?.dependencies ?? [])],
    queryFn: async () => {
      const headers = authHeadersForSession(session);

      const fullPath = withBase(path);
      const response = await fetch(fullPath, {
        headers,
        credentials: 'include',
        body: options?.body ? JSON.stringify(options.body) : undefined,
        method: options?.method ?? 'GET',
      });

      if (response.status === 401) {
        throw new ApiError(UNAUTHORIZED_ERROR, 401);
      }

      if (response.status === 403) {
        throw new ApiError(FORBIDDEN_ERROR, 403);
      }

      if (!response.ok) {
        const message = extractResponseError(await response.text(), response.status);
        throw new ApiError(message, response.status);
      }

      return response.json();
    },
    enabled,
    ...(options?.staleTime !== undefined && { staleTime: options.staleTime }),
    ...(options?.gcTime !== undefined && { gcTime: options.gcTime }),
    retry:
      options?.retry ??
      ((failureCount, error) => {
        if (error.message === UNAUTHORIZED_ERROR || error.message === FORBIDDEN_ERROR) return false;
        if (error instanceof ApiError && error.status >= 400 && error.status < 500) return false;
        return failureCount < 3;
      }),
    ...(options?.select !== undefined && { select: options.select }),
    ...(options?.placeholderData !== undefined && { placeholderData: options.placeholderData }),
    ...(options?.refetchInterval !== undefined && { refetchInterval: options.refetchInterval }),
  });
};

export default useQuery;
