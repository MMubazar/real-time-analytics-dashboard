/** Structured fields attached to a log line. */
export type LogContext = Record<string, unknown>;

/**
 * Logging port.
 *
 * `child` is the important method: the HTTP layer creates a child logger carrying
 * the request id and passes it down, so every line emitted while handling a
 * request is correlatable without any call site remembering to include the id.
 */
export interface ILogger {
  debug(message: string, context?: LogContext): void;
  info(message: string, context?: LogContext): void;
  warn(message: string, context?: LogContext): void;
  error(message: string, error?: unknown, context?: LogContext): void;
  child(bindings: LogContext): ILogger;
}
