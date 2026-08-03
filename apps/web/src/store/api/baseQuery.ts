import { API_PREFIX, ErrorCode } from '@analytics/shared';
import type { ApiError, ApiSuccess, AuthTokens } from '@analytics/shared';
import {
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query';
import type { RootState } from '../index';
import { loggedOut, tokensRefreshed } from '../slices/authSlice';

export const API_URL = process.env['NEXT_PUBLIC_API_URL'] ?? 'http://localhost:4000';

const rawBaseQuery = fetchBaseQuery({
  baseUrl: `${API_URL}${API_PREFIX}`,
  prepareHeaders(headers, { getState }) {
    const token = (getState() as RootState).auth.accessToken;
    if (token) headers.set('authorization', `Bearer ${token}`);
    return headers;
  },
});

/**
 * Serializes concurrent refresh attempts.
 *
 * A dashboard fires eight queries at once. When the access token expires they all
 * get 401 together, and without this every one of them would post its own refresh.
 * Since refresh tokens rotate, the first would succeed and the rest would present
 * an already-used token — which the API correctly treats as theft and revokes the
 * entire family, logging the user out. Holding a single in-flight promise means one
 * refresh happens and the other seven await its result.
 */
let refreshInFlight: Promise<AuthTokens | null> | null = null;

/**
 * Base query with transparent token refresh.
 *
 * On a 401 whose code is `TOKEN_EXPIRED` it refreshes once and replays the original
 * request. Any other 401 — invalid token, deleted account, reused refresh token —
 * is terminal and logs out, because retrying would just fail again.
 */
export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extraOptions) => {
  let result = await rawBaseQuery(args, api, extraOptions);

  if (result.error?.status !== 401) return result;

  const code = errorCodeOf(result.error);
  if (code !== ErrorCode.TOKEN_EXPIRED) {
    api.dispatch(loggedOut());
    return result;
  }

  const state = api.getState() as RootState;
  const refreshToken = state.auth.refreshToken;
  if (!refreshToken) {
    api.dispatch(loggedOut());
    return result;
  }

  refreshInFlight ??= (async () => {
    try {
      const response = await fetch(`${API_URL}${API_PREFIX}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as ApiSuccess<{ tokens: AuthTokens }>;
      return body.data.tokens;
    } catch {
      return null;
    } finally {
      // Cleared in a microtask so every awaiter observes the same settled promise
      // before the slot reopens.
      queueMicrotask(() => {
        refreshInFlight = null;
      });
    }
  })();

  const tokens = await refreshInFlight;

  if (!tokens) {
    api.dispatch(loggedOut());
    return result;
  }

  api.dispatch(tokensRefreshed(tokens));
  // Replayed with the new token, which `prepareHeaders` now reads from the store.
  result = await rawBaseQuery(args, api, extraOptions);
  return result;
};

/** Pulls the machine-readable code out of an error body. */
export function errorCodeOf(error: FetchBaseQueryError): string | null {
  if (!('data' in error) || typeof error.data !== 'object' || error.data === null) {
    return null;
  }
  const body = error.data as Partial<ApiError>;
  return body.error?.code ?? null;
}

/** Human-readable message from an RTK Query error, for toasts and inline errors. */
export function errorMessageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'status' in error) {
    const fetchError = error as FetchBaseQueryError;

    if (fetchError.status === 'FETCH_ERROR') {
      // The most common local failure by far, so it gets an actionable message
      // rather than "TypeError: Failed to fetch".
      return 'Could not reach the API. Is the server running on port 4000?';
    }

    if (
      'data' in fetchError &&
      typeof fetchError.data === 'object' &&
      fetchError.data !== null
    ) {
      const body = fetchError.data as Partial<ApiError>;
      if (body.error?.message) {
        const details = body.error.details
          ?.map((d) => `${d.path}: ${d.message}`)
          .join(', ');
        return details ? `${body.error.message} (${details})` : body.error.message;
      }
    }
    return `Request failed with status ${String(fetchError.status)}`;
  }
  return 'An unexpected error occurred.';
}

/**
 * Unwraps the API envelope.
 *
 * Every endpoint uses `transformResponse: unwrap` so components receive the payload
 * directly and never have to reach through `.data.data`.
 */
export function unwrap<T>(response: ApiSuccess<T>): T {
  return response.data;
}
