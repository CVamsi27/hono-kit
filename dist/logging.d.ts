import { type Logger } from "pino";
import { type PinoLogger } from "hono-pino";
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
export declare const DEFAULT_REQUEST_ID_HEADER = "x-request-id";
/**
 * Create a pino logger.
 */
export declare function createLogger(options: LoggerOptions): Logger;
/**
 * Resolve the request id for a request: the incoming header value when
 * present, otherwise a freshly generated id.
 */
export declare function resolveRequestId(c: Context, options?: {
    header?: string;
    generate?: () => string;
}): string;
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
export declare function createRequestLogger(options: RequestLoggerOptions): RequestLogger;
//# sourceMappingURL=logging.d.ts.map