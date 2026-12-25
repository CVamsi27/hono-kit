import type { Context, MiddlewareHandler } from "hono";
/**
 * The exact header set used by clinicflow for its public prescription (Rx)
 * portal routes. Kept byte-for-byte identical so the portal behaviour does
 * not change when it is migrated onto this middleware.
 *
 * @see clinicflow/src/server/static.ts
 */
export declare const RX_SECURITY_HEADERS: Readonly<Record<string, string>>;
export declare const DEFAULT_CONTENT_SECURITY_POLICY: string;
/**
 * Baseline header set for JSON APIs. Apps that only need the clinicflow Rx
 * behaviour should pass `RX_SECURITY_HEADERS` as `headers` instead.
 */
export declare const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>>;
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
export declare function resolveSecurityHeaders(options?: SecurityHeadersOptions): Record<string, string>;
/**
 * Apply a header record to a Hono context. Equivalent to clinicflow's
 * `applyRxSecurityHeaders`.
 */
export declare function applySecurityHeaders(c: Context, headers: Readonly<Record<string, string>>): void;
/**
 * Middleware that sets security headers on every (non-excluded) response.
 */
export declare function createSecurityHeaders(options?: SecurityHeadersOptions): MiddlewareHandler;
//# sourceMappingURL=security-headers.d.ts.map