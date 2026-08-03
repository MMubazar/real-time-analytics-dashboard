import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AuthSession, AuthTokens, AuthenticatedUser } from '@analytics/shared';

/**
 * Where tokens live, and why.
 *
 * `localStorage` survives a reload, which is what makes the session persist. The
 * access token is ALSO mirrored into a readable cookie so Server Components can
 * fetch the first payload during SSR — `next/headers` can read cookies but has no
 * access to localStorage.
 *
 * That cookie is deliberately not `httpOnly`, and the tradeoff is worth stating
 * plainly: an `httpOnly` cookie set by the API would resist XSS token theft, but
 * the token would then be unreadable by the client code that needs it for the
 * `Authorization` header and the Socket.io handshake. Given the token is already
 * in `localStorage` — which any XSS can read — a readable cookie adds no new
 * exposure. The real mitigations are the 15-minute access-token lifetime and
 * server-side refresh-token rotation, both of which are implemented.
 */
const ACCESS_KEY = 'analytics.accessToken';
const REFRESH_KEY = 'analytics.refreshToken';
const USER_KEY = 'analytics.user';
export const ACCESS_COOKIE = 'analytics_at';

export interface AuthState {
  user: AuthenticatedUser | null;
  accessToken: string | null;
  refreshToken: string | null;
  /**
   * True until the persisted session has been read from storage. The UI must not
   * decide "logged out" before this flips, or a reload would bounce an
   * authenticated user to the login screen for one frame.
   */
  initializing: boolean;
}

const initialState: AuthState = {
  user: null,
  accessToken: null,
  refreshToken: null,
  initializing: true,
};

function persist(session: AuthSession): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(ACCESS_KEY, session.tokens.accessToken);
  window.localStorage.setItem(REFRESH_KEY, session.tokens.refreshToken);
  window.localStorage.setItem(USER_KEY, JSON.stringify(session.user));
  writeAccessCookie(session.tokens.accessToken, session.tokens.expiresIn);
}

function writeAccessCookie(token: string, maxAgeSec: number): void {
  if (typeof document === 'undefined') return;
  // `SameSite=Lax` blocks the cookie on cross-site requests, which removes the
  // CSRF vector that a `None` cookie would open.
  document.cookie = `${ACCESS_COOKIE}=${encodeURIComponent(token)}; path=/; max-age=${maxAgeSec}; samesite=lax`;
}

function clearPersisted(): void {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(ACCESS_KEY);
  window.localStorage.removeItem(REFRESH_KEY);
  window.localStorage.removeItem(USER_KEY);
  document.cookie = `${ACCESS_COOKIE}=; path=/; max-age=0; samesite=lax`;
}

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    /** Rehydrates from storage on mount. Bad JSON is treated as no session. */
    restoreSession(state) {
      state.initializing = false;
      if (typeof window === 'undefined') return;

      const accessToken = window.localStorage.getItem(ACCESS_KEY);
      const refreshToken = window.localStorage.getItem(REFRESH_KEY);
      const rawUser = window.localStorage.getItem(USER_KEY);
      if (!accessToken || !refreshToken || !rawUser) return;

      try {
        state.user = JSON.parse(rawUser) as AuthenticatedUser;
        state.accessToken = accessToken;
        state.refreshToken = refreshToken;
        // The cookie has a short max-age and may have expired while the tab was
        // closed, so it is rewritten from the surviving localStorage value.
        writeAccessCookie(accessToken, 900);
      } catch {
        clearPersisted();
      }
    },

    sessionEstablished(state, action: PayloadAction<AuthSession>) {
      state.user = action.payload.user;
      state.accessToken = action.payload.tokens.accessToken;
      state.refreshToken = action.payload.tokens.refreshToken;
      state.initializing = false;
      persist(action.payload);
    },

    /** Applies a rotated token pair without disturbing the user object. */
    tokensRefreshed(state, action: PayloadAction<AuthTokens>) {
      state.accessToken = action.payload.accessToken;
      state.refreshToken = action.payload.refreshToken;
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(ACCESS_KEY, action.payload.accessToken);
        window.localStorage.setItem(REFRESH_KEY, action.payload.refreshToken);
        writeAccessCookie(action.payload.accessToken, action.payload.expiresIn);
      }
    },

    loggedOut(state) {
      state.user = null;
      state.accessToken = null;
      state.refreshToken = null;
      state.initializing = false;
      clearPersisted();
    },
  },
});

export const { restoreSession, sessionEstablished, tokensRefreshed, loggedOut } =
  authSlice.actions;

export default authSlice.reducer;
