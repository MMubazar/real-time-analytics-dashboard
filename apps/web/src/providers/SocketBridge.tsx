'use client';

import { RealtimeEvent } from '@analytics/shared';
import type { ActivityItem, MetricsTick, RealtimeNotification } from '@analytics/shared';
import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { analyticsApi } from '@/store/api/analyticsApi';
import { applyLiveTick } from '@/store/liveChartPatch';
import {
  activityReceived,
  connectionStatusChanged,
  notificationReceived,
  tickReceived,
} from '@/store/slices/realtimeSlice';

const SOCKET_URL =
  process.env['NEXT_PUBLIC_SOCKET_URL'] ??
  process.env['NEXT_PUBLIC_API_URL'] ??
  'http://localhost:4000';

/**
 * Bridges Socket.io into Redux.
 *
 * Renders nothing — it exists purely to own the socket's lifecycle, which is why it
 * lives above the routes rather than inside a dashboard component. A socket owned by
 * a page component would tear down and reconnect on every navigation.
 *
 * The connection is keyed on the access token. When the token rotates, the effect
 * re-runs and reconnects with the new one; the old socket is closed in the cleanup,
 * so there is never more than one live connection duplicating every event into the
 * store.
 */
export function SocketBridge() {
  const dispatch = useAppDispatch();
  const accessToken = useAppSelector((state) => state.auth.accessToken);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!accessToken) {
      dispatch(connectionStatusChanged('idle'));
      return;
    }

    dispatch(connectionStatusChanged('connecting'));

    const socket = io(SOCKET_URL, {
      auth: { token: accessToken },
      // Polling first, then upgrade. A network that blocks WebSocket upgrades still
      // gets live data instead of a silently dead feed.
      transports: ['polling', 'websocket'],
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1_000,
      // Capped so a long outage does not grow the retry interval without bound.
      reconnectionDelayMax: 10_000,
      timeout: 12_000,
    });
    socketRef.current = socket;

    socket.on('connect', () => dispatch(connectionStatusChanged('connected')));
    socket.on('disconnect', () => dispatch(connectionStatusChanged('disconnected')));

    socket.on('connect_error', () => {
      // An expired token fails the handshake. Nothing is done here: the next REST
      // call gets a 401, the base query refreshes, the token in the store changes,
      // and this effect re-runs with a valid one. Refreshing from here as well
      // would race that path and risk a double-rotation.
      dispatch(connectionStatusChanged('disconnected'));
    });

    socket.on(RealtimeEvent.ACTIVITY_NEW, (item: ActivityItem) => {
      dispatch(activityReceived(item));
    });

    socket.on(RealtimeEvent.METRICS_TICK, (tick: MetricsTick) => {
      // Two effects, deliberately separate:
      //   `tickReceived`  → live counters and the "+N live" KPI badge (client state)
      //   `applyLiveTick` → patches the cached chart series so the lines actually move
      // Invalidating tags here instead would refetch four endpoints every two seconds
      // for every connected client.
      dispatch(tickReceived(tick));
      dispatch(applyLiveTick(tick));
    });

    socket.on(RealtimeEvent.NOTIFICATION_NEW, (notification: RealtimeNotification) => {
      dispatch(notificationReceived(notification));
      // A notification means something materially changed — a large order — so the
      // cached aggregates are refetched rather than waiting for the poll interval.
      dispatch(analyticsApi.util.invalidateTags(['Overview']));
    });

    return () => {
      socket.removeAllListeners();
      socket.close();
      socketRef.current = null;
    };
  }, [accessToken, dispatch]);

  return null;
}
