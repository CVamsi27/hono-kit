import type { Context, MiddlewareHandler } from "hono";

/**
 * The exact header set used by clinicflow for its public prescription (Rx)
 * portal routes. Kept byte-for-byte identical so the portal behaviour does
 * not change when it is migrated onto this middleware.
 *
 * @see clinicflow/src/server/static.ts
 */
export const RX_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "no-store",
});

export const DEFAULT_CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "img-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self'",
  "connect-src 'self'",
  "font-src 'self' data:",
].join("; ");

/**
 * Baseline header set for JSON APIs. Apps that only need the clinicflow Rx
 * behaviour should pass `RX_SECURITY_HEADERS` as `headers` instead.
 */
export const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> =
  Object.freeze({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
    "Cache-Control": "no-store",
    "Content-Security-Policy": DEFAULT_CONTENT_SECURITY_POLICY,
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });

export interface SecurityHeadersOptions {
  /**
   * Base header set. Defaults to {@link DEFAULT_SECURITY_HEADERS}. Pass
   * {@link RX_SECURITY_HEADERS} to reproduce the clinicflow Rx portal.
   */
  headers?: Readonly<Record<string, string>>;
  /** Merged on top of `headers`; wins on conflicts. */
  overrides?: Readonly<Record<string, string>>;
  /**
   * Replaces the `Content-Security-Policy` value. Pass `false` to drop the
   * header entirely.
   */
  contentSecurityPolicy?: string | false;
  /** Return `true` to skip the middleware for a given request path. */
  exclude?: (path: string) => boolean;
}

/**
 * Merge the option layers into the final header record.
 */
export function resolveSecurityHeaders(
  options: SecurityHeadersOptions = {},
): Record<string, string> {
  const base = options.headers ?? DEFAULT_SECURITY_HEADERS;
  const merged: Record<string, string> = { ...base, ...(options.overrides ?? {}) };

  if (options.contentSecurityPolicy === false) {
    delete merged["Content-Security-Policy"];
  } else if (typeof options.contentSecurityPolicy === "string") {
    merged["Content-Security-Policy"] = options.contentSecurityPolicy;
  }

  return merged;
}

/**
 * Apply a header record to a Hono context. Equivalent to clinicflow's
 * `applyRxSecurityHeaders`.
 */
export function applySecurityHeaders(
  c: Context,
  headers: Readonly<Record<string, string>>,
): void {
  for (const [key, value] of Object.entries(headers)) {
    c.header(key, value);
  }
}

/**
 * Middleware that sets security headers on every (non-excluded) response.
 */
export function createSecurityHeaders(
  options: SecurityHeadersOptions = {},
): MiddlewareHandler {
  const headers = resolveSecurityHeaders(options);

  return async (c, next) => {
    if (options.exclude?.(c.req.path)) {
      return next();
    }
    applySecurityHeaders(c, headers);
    await next();
  };
}
