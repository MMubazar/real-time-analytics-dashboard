import pino, { type Logger as Pino } from 'pino';
import type { ILogger, LogContext } from '../../application/ports/ILogger';

/**
 * Fields scrubbed from every log line.
 *
 * Structured logging makes it easy to log a whole request object, which is exactly
 * how credentials and tokens end up in a log aggregator that a wider audience can
 * read. Redaction is applied by pino itself, so it cannot be bypassed by a call
 * site that forgets.
 */
const REDACTED_PATHS = [
  'password',
  'passwordHash',
  'accessToken',
  'refreshToken',
  'authorization',
  'req.headers.authorization',
  'req.headers.cookie',
  '*.password',
  '*.passwordHash',
  '*.refreshToken',
];

export interface PinoLoggerOptions {
  level: string;
  pretty: boolean;
  version: string;
}

export class PinoLogger implements ILogger {
  constructor(private readonly logger: Pino) {}

  static create(options: PinoLoggerOptions): PinoLogger {
    const base = pino({
      level: options.level,
      base: { service: 'analytics-api', version: options.version },
      redact: { paths: REDACTED_PATHS, censor: '[redacted]' },
      // ISO timestamps rather than epoch millis: logs are read by humans during
      // an incident far more often than they are parsed by machines.
      timestamp: pino.stdTimeFunctions.isoTime,
      formatters: {
        level: (label) => ({ level: label }),
      },
      ...(options.pretty
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                colorize: true,
                translateTime: 'HH:MM:ss.l',
                ignore: 'pid,hostname,service,version',
              },
            },
          }
        : {}),
    });

    return new PinoLogger(base);
  }

  debug(message: string, context?: LogContext): void {
    this.logger.debug(context ?? {}, message);
  }

  info(message: string, context?: LogContext): void {
    this.logger.info(context ?? {}, message);
  }

  warn(message: string, context?: LogContext): void {
    this.logger.warn(context ?? {}, message);
  }

  error(message: string, error?: unknown, context?: LogContext): void {
    // Errors are serialized explicitly. Passing an Error inside a plain object
    // yields `{}` in JSON, because name/message/stack are non-enumerable.
    const payload: LogContext = { ...context };
    if (error instanceof Error) {
      payload['err'] = {
        name: error.name,
        message: error.message,
        stack: error.stack,
      };
    } else if (error !== undefined) {
      payload['err'] = String(error);
    }
    this.logger.error(payload, message);
  }

  child(bindings: LogContext): ILogger {
    return new PinoLogger(this.logger.child(bindings));
  }

  /** Escape hatch for `pino-http`, which needs the underlying instance. */
  raw(): Pino {
    return this.logger;
  }
}

/** No-op logger for unit tests, so a use-case test produces no output. */
export class SilentLogger implements ILogger {
  debug(): void {}
  info(): void {}
  warn(): void {}
  error(): void {}
  child(): ILogger {
    return this;
  }
}
