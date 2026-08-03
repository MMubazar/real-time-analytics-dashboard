import { configureStore } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { analyticsApi } from './api/analyticsApi';
import authReducer from './slices/authSlice';
import filtersReducer from './slices/filtersSlice';
import realtimeReducer from './slices/realtimeSlice';
import uiReducer from './slices/uiSlice';

/**
 * Store factory.
 *
 * A factory rather than a module-level singleton because Next.js renders on the
 * server: a shared store instance would leak one user's state into another user's
 * request. Each request — and each client mount — gets its own.
 */
export function makeStore() {
  return configureStore({
    reducer: {
      auth: authReducer,
      filters: filtersReducer,
      realtime: realtimeReducer,
      ui: uiReducer,
      [analyticsApi.reducerPath]: analyticsApi.reducer,
    },

    middleware: (getDefaultMiddleware) =>
      getDefaultMiddleware({
        serializableCheck: {
          // RTK Query's internal lifecycle actions carry non-serializable values
          // by design. Everything the app dispatches itself is plain JSON —
          // dates are ISO strings in the filter slice for exactly this reason.
          ignoredActions: [
            'analyticsApi/executeQuery/pending',
            'analyticsApi/executeQuery/fulfilled',
            'analyticsApi/executeQuery/rejected',
          ],
        },
        // The activity feed is a bounded array that mutates on every push; the
        // immutability check would walk it on each dispatch. Kept in development
        // only, where the cost buys real safety.
        immutableCheck: process.env.NODE_ENV !== 'production',
      }).concat(analyticsApi.middleware),

    devTools: process.env.NODE_ENV !== 'production',
  });
}

export type AppStore = ReturnType<typeof makeStore>;
export type RootState = ReturnType<AppStore['getState']>;
export type AppDispatch = AppStore['dispatch'];

/** Wires `refetchOnReconnect` and `refetchOnFocus` to real browser events. */
export function initStoreListeners(store: AppStore): () => void {
  return setupListeners(store.dispatch);
}
