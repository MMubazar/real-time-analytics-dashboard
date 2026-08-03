import { ACTIVITY_FEED_LIMIT, NOTIFICATION_LIMIT } from '@analytics/shared';
import type { ActivityItem, MetricsTick, RealtimeNotification } from '@analytics/shared';
import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

export type ConnectionStatus = 'idle' | 'connecting' | 'connected' | 'disconnected';

export interface RealtimeState {
  status: ConnectionStatus;
  /** Newest first. Bounded — see the ring-buffer note below. */
  activity: ActivityItem[];
  notifications: RealtimeNotification[];
  unreadCount: number;
  activeVisitors: number;
  connectedClients: number;
  lastTickAt: string | null;
  /**
   * Metric deltas accumulated since the last data refetch. Shown as a "+N since
   * you loaded this" hint on the KPI cards, then cleared when fresh totals land.
   */
  pendingDeltas: Record<string, number>;
}

const initialState: RealtimeState = {
  status: 'idle',
  activity: [],
  notifications: [],
  unreadCount: 0,
  activeVisitors: 0,
  connectedClients: 0,
  lastTickAt: null,
  pendingDeltas: {},
};

/**
 * Live state pushed over Socket.io.
 *
 * `activity` and `notifications` are hard-capped ring buffers. A dashboard left
 * open on a busy tenant receives events indefinitely, and an unbounded array is a
 * memory leak that also makes React re-render a list that grows without limit.
 * Trimming on every push keeps both bounded regardless of uptime.
 */
const realtimeSlice = createSlice({
  name: 'realtime',
  initialState,
  reducers: {
    connectionStatusChanged(state, action: PayloadAction<ConnectionStatus>) {
      state.status = action.payload;
      if (action.payload === 'disconnected') {
        // Stale once the socket drops: continuing to display the last figure would
        // assert a live count that is no longer being updated.
        state.activeVisitors = 0;
        state.connectedClients = 0;
      }
    },

    activityReceived(state, action: PayloadAction<ActivityItem>) {
      // De-duplicated by id: a reconnect can replay an item the backfill already
      // supplied, and React keys must stay unique.
      if (state.activity.some((item) => item.id === action.payload.id)) return;
      state.activity.unshift(action.payload);
      if (state.activity.length > ACTIVITY_FEED_LIMIT) {
        state.activity.length = ACTIVITY_FEED_LIMIT;
      }
    },

    /** Seeds the feed from the REST backfill when the dashboard first mounts. */
    activityBackfilled(
      state,
      action: PayloadAction<{
        items: ActivityItem[];
        activeVisitors: number;
        connectedClients: number;
      }>,
    ) {
      state.activity = action.payload.items.slice(0, ACTIVITY_FEED_LIMIT);
      state.activeVisitors = action.payload.activeVisitors;
      state.connectedClients = action.payload.connectedClients;
    },

    tickReceived(state, action: PayloadAction<MetricsTick>) {
      state.activeVisitors = action.payload.activeVisitors;
      state.lastTickAt = action.payload.at;
      for (const [key, value] of Object.entries(action.payload.deltas)) {
        state.pendingDeltas[key] = (state.pendingDeltas[key] ?? 0) + (value ?? 0);
      }
    },

    /** Called once refetched totals already include what the deltas described. */
    pendingDeltasCleared(state) {
      state.pendingDeltas = {};
    },

    notificationReceived(state, action: PayloadAction<RealtimeNotification>) {
      if (state.notifications.some((n) => n.id === action.payload.id)) return;
      state.notifications.unshift(action.payload);
      if (state.notifications.length > NOTIFICATION_LIMIT) {
        state.notifications.length = NOTIFICATION_LIMIT;
      }
      state.unreadCount += 1;
    },

    notificationsMarkedRead(state) {
      state.unreadCount = 0;
      for (const notification of state.notifications) notification.read = true;
    },

    notificationsCleared(state) {
      state.notifications = [];
      state.unreadCount = 0;
    },
  },
});

export const {
  connectionStatusChanged,
  activityReceived,
  activityBackfilled,
  tickReceived,
  pendingDeltasCleared,
  notificationReceived,
  notificationsMarkedRead,
  notificationsCleared,
} = realtimeSlice.actions;

export default realtimeSlice.reducer;
