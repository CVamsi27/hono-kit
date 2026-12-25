import { randomUUID } from "node:crypto";
import { pino, type Logger } from "pino";
import { pinoLogger, type PinoLogger } from "hono-pino";
import type { Context, MiddlewareHandler } from "hono";

export interface LoggerOptions {
  /** Service name, e.g. `clinicflow`. */
  name: string;
  /** Log level. Defaults to `info`. */
  level?: string;
  /** Pino redaction paths, e.g. `["req.headers.authorization"]`. */
  redact?: string | string[];
  /** Extra fields attached to every log line. */
  base?: Record<string, unknown>;
}

export interface RequestLoggerOptions extends LoggerOptions {
  /** Use an existing pino instance instead of creating one. */
  logger?: Logger;
  /** Header used to read and echo the request id. Defaults to `x-request-id`. */
  requestIdHeader?: string;
  /** Generates a request id when the incoming header is missing. */
  generateRequestId?: () => string;
}

/** Context variables populated by {@link createRequestLogger}. */
export interface RequestLoggerEnv {
  Variables: {
    logger: PinoLogger;
    requestId: string;
  };
}

export interface RequestLogger {
  /** The pino instance used by the middleware. */
  logger: Logger;
  /** Middleware that installs the logger and logs one line per request. */
  middleware: MiddlewareHandler<RequestLoggerEnv>;
}

export const DEFAULT_REQUEST_ID_HEADER = "x-request-id";

/**
 * Create a pino logger.
 */
export function createLogger(options: LoggerOptions): Logger {
  return pino({
    name: options.name,
    level: options.level ?? "info",
    ...(options.redact ? { redact: [options.redact].flat() } : {}),
    ...(options.base ? { base: options.base } : {}),
  });
}

/**
 * Resolve the request id for a request: the incoming header value when
 * present, otherwise a freshly generated id.
 */
export function resolveRequestId(
  c: Context,
  options: {
    header?: string;
    generate?: () => string;
  } = {},
): string {
  const header = (options.header ?? DEFAULT_REQUEST_ID_HEADER).toLowerCase();
  const incoming = c.req.header(header)?.trim();
  if (incoming) {
    return incoming;
  }
  return (options.generate ?? (() => randomUUID()))();
}

/**
 * Create a structured logger plus the Hono middleware that uses it.
 *
 * The middleware correlates every log line with a request id and emits one
 * line per request containing the method, path, status and duration.
 *
 * @example
 * ```ts
 * const { logger, middleware } = createRequestLogger({ name: "clinicflow" });
 * app.use(middleware);
 * app.get("/healthz", (c) => c.get("logger").info("ok"));
 * ```
 */
export function createRequestLogger(
  options: RequestLoggerOptions,
): RequestLogger {
  const logger =
    options.logger ??
    createLogger({
      name: options.name,
      ...(options.level ? { level: options.level } : {}),
      ...(options.redact ? { redact: options.redact } : {}),
      ...(options.base ? { base: options.base } : {}),
    });

  const header = (options.requestIdHeader ?? DEFAULT_REQUEST_ID_HEADER).toLowerCase();
  const generate = options.generateRequestId ?? (() => randomUUID());

  // Installs the logger on the context without hono-pino's own HTTP logging,
  // so exactly one line per request is emitted below. The cast widens
  // hono-pino's narrower context type to the one this package exposes.
  const installLogger = pinoLogger({
    pino: logger,
    http: false,
  }) as unknown as MiddlewareHandler<RequestLoggerEnv>;

  const logRequest: MiddlewareHandler<RequestLoggerEnv> = async (c, next) => {
    await installLogger(c, async () => {
      const requestId = resolveRequestId(c, { header, generate });
      c.set("requestId", requestId);
      c.header(header, requestId);

      const startedAt = performance.now();
      await next();
      const durationMs = Math.round((performance.now() - startedAt) * 1000) / 1000;

      const payload = {
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        durationMs,
      };

      const requestLogger = c.get("logger");
      if (c.error) {
        requestLogger.error({ ...payload, err: c.error }, "request failed");
        return;
      }
      requestLogger.info(payload, "request completed");
    });
  };

  return { logger, middleware: logRequest };
}
