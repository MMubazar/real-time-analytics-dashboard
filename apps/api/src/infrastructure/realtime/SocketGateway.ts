import { RealtimeEvent } from '@analytics/shared';
import type {
  ActivityItem,
  MetricsTick,
  RealtimeNotification,
  UserRole,
} from '@analytics/shared';
import { createAdapter } from '@socket.io/redis-adapter';
import type Redis from 'ioredis';
import type { Server as HttpServer } from 'node:http';
import { Server as IOServer, type Socket } from 'socket.io';
import type { IEventBus } from '../../application/ports/IEventBus';
import type { ILogger } from '../../application/ports/ILogger';
import type { ITokenService } from '../../application/ports/ITokenService';

/** Per-socket state established during the handshake. */
interface SocketAuth {
  userId: string;
  organizationId: string;
  role: UserRole;
}

declare module 'socket.io' {
  interface Socket {
    auth?: SocketAuth;
  }
}

export interface SocketGatewayOptions {
  corsOrigins: string[];
  tokens: ITokenService;
  logger: ILogger;
  /** Duplicated clients for the Redis adapter's pub/sub pair. */
  pubClient: Redis;
  subClient: Redis;
}

/**
 * Socket.io transport for the real-time layer.
 *
 * **Authentication happens in the handshake, not after connect.** A socket that
 * fails to authenticate is rejected before it joins anything, so there is no window
 * in which an anonymous connection is subscribed to a tenant's data. Doing this
 * check in a `connection` handler instead would leave that window open.
 *
 * **A room per organization is the tenant boundary.** Emits are addressed to
 * `org:{id}`, never broadcast, so a socket cannot receive another tenant's events
 * even if it asks — the client has no way to name a room it was not placed in.
 *
 * **The Redis adapter makes emits cross-instance.** With several API replicas, an
 * ingest handled by instance A must reach a dashboard connected to instance B. The
 * adapter turns each emit into a Redis pub/sub message that every instance
 * re-broadcasts to its own local sockets.
 */
export class SocketGateway implements IEventBus {
  private readonly io: IOServer;
  /** Whether `attach()` has bound this gateway to an HTTP server. */
  private attached = false;

  constructor(private readonly options: SocketGatewayOptions) {
    // Constructed detached, then bound with `attach()`. See the note there — the
    // order in which the HTTP server acquires its listeners is load-bearing.
    this.io = new IOServer({
      cors: {
        origin: options.corsOrigins,
        credentials: true,
      },
      // Sits behind the same path as the HTTP API so one origin serves both.
      path: '/socket.io',
      // Poll first, then upgrade. Long-polling works through proxies that block
      // WebSocket upgrades, so the dashboard still receives data on a hostile
      // network instead of silently showing nothing.
      transports: ['polling', 'websocket'],
      // Beyond one missed interval the client is treated as gone, which keeps the
      // "connected clients" figure honest.
      pingInterval: 25_000,
      pingTimeout: 20_000,
    });

    this.io.adapter(createAdapter(options.pubClient, options.subClient));

    this.io.use((socket, next) => this.authenticate(socket, next));
    this.io.on('connection', (socket) => this.onConnection(socket));
  }

  /**
   * Binds to the HTTP server.
   *
   * **Must be called AFTER the Express app is registered as a request listener,**
   * which is why this is a separate method rather than a constructor argument.
   *
   * engine.io's `attach` snapshots the server's existing `request` listeners,
   * removes them, and installs one of its own that handles `/socket.io/*` and
   * forwards everything else to the snapshot. Attaching first and adding Express
   * afterwards means that snapshot is empty, so both listeners run for every
   * handshake: engine.io writes its response, then Express fails to match the path,
   * 404s, and throws `ERR_HTTP_HEADERS_SENT` on a response that is already sent.
   * That surfaces as an uncaught exception and takes the process down on the first
   * WebSocket poll.
   */
  attach(httpServer: HttpServer): void {
    this.attached = true;
    this.io.attach(httpServer, {
      path: '/socket.io',
      transports: ['polling', 'websocket'],
      pingInterval: 25_000,
      pingTimeout: 20_000,
    });
  }

  /**
   * Handshake gate.
   *
   * The token is read from `auth.token` rather than a query parameter, because
   * query strings are logged by proxies and would put a bearer token in access logs.
   */
  private authenticate(socket: Socket, next: (err?: Error) => void): void {
    const token =
      (socket.handshake.auth as { token?: string } | undefined)?.token ??
      extractBearer(socket.handshake.headers.authorization);

    if (!token) {
      next(new Error('UNAUTHENTICATED'));
      return;
    }

    try {
      const claims = this.options.tokens.verifyAccessToken(token);
      socket.auth = {
        userId: claims.sub,
        organizationId: claims.org,
        role: claims.role,
      };
      next();
    } catch {
      // Deliberately opaque: the client only needs to know to refresh and retry.
      next(new Error('UNAUTHENTICATED'));
    }
  }

  private onConnection(socket: Socket): void {
    const auth = socket.auth;
    if (!auth) {
      // Unreachable given the middleware above, but a socket without auth must
      // never reach a room.
      socket.disconnect(true);
      return;
    }

    const room = orgRoom(auth.organizationId);
    void socket.join(room);

    this.options.logger.debug('Socket connected', {
      socketId: socket.id,
      userId: auth.userId,
      organizationId: auth.organizationId,
    });

    socket.emit(RealtimeEvent.CONNECTED, {
      organizationId: auth.organizationId,
      at: new Date().toISOString(),
    });

    socket.on('disconnect', (reason) => {
      this.options.logger.debug('Socket disconnected', {
        socketId: socket.id,
        reason,
      });
    });
  }

  async publishActivity(item: ActivityItem): Promise<void> {
    this.io.to(orgRoom(item.organizationId)).emit(RealtimeEvent.ACTIVITY_NEW, item);
  }

  async publishMetricsTick(tick: MetricsTick): Promise<void> {
    this.io.to(orgRoom(tick.organizationId)).emit(RealtimeEvent.METRICS_TICK, tick);
  }

  async publishNotification(notification: RealtimeNotification): Promise<void> {
    this.io
      .to(orgRoom(notification.organizationId))
      .emit(RealtimeEvent.NOTIFICATION_NEW, notification);
  }

  /**
   * Sockets in a tenant's room across every instance.
   *
   * `fetchSockets` is used rather than reading the local room map, because the
   * local map only knows about this process — a two-replica deployment would
   * report half the real count.
   */
  async connectionCount(organizationId: string): Promise<number> {
    try {
      const sockets = await this.io.in(orgRoom(organizationId)).fetchSockets();
      return sockets.length;
    } catch (err) {
      this.options.logger.warn('Could not count sockets', {
        reason: (err as Error).message,
      });
      return 0;
    }
  }

  /**
   * Releases the adapter and any open sockets.
   *
   * Safe to call whether or not `attach()` ran. Socket.io's own `close()` reaches
   * into the HTTP server it was bound to, so on a never-attached instance it throws
   * on `undefined` — which is exactly the shape of the integration harness, where
   * Supertest drives the Express app directly and no server ever exists. A teardown
   * helper that throws turns a green suite red for no reason.
   */
  async close(): Promise<void> {
    if (!this.attached) {
      // Still disconnect the namespace so the Redis adapter's subscriptions end.
      this.io.disconnectSockets(true);
      return;
    }
    await this.io.close();
  }
}

export function orgRoom(organizationId: string): string {
  return `org:${organizationId}`;
}

function extractBearer(header?: string): string | undefined {
  if (!header?.startsWith('Bearer ')) return undefined;
  return header.slice('Bearer '.length).trim() || undefined;
}
