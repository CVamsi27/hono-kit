import type { Context, MiddlewareHandler } from "hono";
export interface RateLimiterOptions {
    /** Maximum number of requests allowed inside the window. */
    maxRequests: number;
    /** Length of the sliding window in milliseconds. */
    windowMs: number;
    /**
     * Injectable clock returning epoch milliseconds. Defaults to `Date.now`.
     * Tests should inject a deterministic clock.
     */
    now?: () => number;
    /**
     * Injectable clock returning a `Date`. Mirrors the `nowProvider` option used
     * by the sibling apps. Ignored when `now` is supplied.
     */
    nowProvider?: () => Date;
    /** Number of tracked client keys before stale buckets are pruned. Defaults to 1000. */
    maxKeys?: number;
}
export type RateLimitDecision = {
    allowed: true;
    limit: number;
    remaining: number;
    resetAt: number;
} | {
    allowed: false;
    limit: number;
    remaining: 0;
    retryAfterSeconds: number;
    resetAt: number;
};
export interface SlidingWindowLimiter {
    /** Register a hit for `key` and report whether it is allowed. */
    check(key: string): RateLimitDecision;
    /** Forget one key, or every key when called without arguments. */
    reset(key?: string): void;
}
export interface RateLimitErrorBody {
    error: string;
    code: string;
    retryAfterSeconds: number;
    details: {
        limit: number;
        windowMs: number;
        remaining: number;
    };
}
export declare const DEFAULT_RATE_LIMIT_CODE = "RATE_LIMITED";
export declare const DEFAULT_RATE_LIMIT_MESSAGE = "Too many requests. Please retry shortly.";
/**
 * Resolve the client IP address.
 *
 * Honours `cf-connecting-ip` first (Cloudflare), then the left-most entry of
 * `x-forwarded-for`, and finally falls back to `local`.
 *
 * @see clinicflow/src/server/app.ts (`resolveClientIp`)
 */
export declare function resolveClientIp(c: Context): string;
/**
 * Create an in-memory sliding-window rate limiter.
 *
 * Replaces the hand-rolled `createSlidingWindowRateLimiter` helpers that were
 * duplicated across the portfolio. The clock is injectable so tests are
 * deterministic.
 */
export declare function createSlidingWindowLimiter(options: RateLimiterOptions): SlidingWindowLimiter;
export interface RateLimitMiddlewareOptions extends RateLimiterOptions {
    /** Message returned in the 429 body. */
    message?: string;
    /** Machine readable code returned in the 429 body. */
    code?: string;
    /** Overrides the default client-IP key. */
    keyGenerator?: (c: Context) => string;
    /** Reuse an existing limiter instead of creating one. */
    limiter?: SlidingWindowLimiter;
    /** Emit `X-RateLimit-*` headers. Defaults to `true`. */
    standardHeaders?: boolean;
}
/**
 * Sliding-window rate limiting middleware.
 *
 * Returns HTTP 429 with a `Retry-After` header and a
 * `{ error, code, retryAfterSeconds, details }` body.
 */
export declare function createRateLimitMiddleware(options: RateLimitMiddlewareOptions): MiddlewareHandler;
export interface HonoRateLimiterAdapterOptions {
    /** Maximum number of requests allowed inside the window. */
    maxRequests: number;
    /** Length of the window in milliseconds. */
    windowMs: number;
    /** Overrides the default client-IP key. */
    keyGenerator?: (c: Context) => string;
    /** Message returned in the 429 body. */
    message?: string;
    /** Machine readable code returned in the 429 body. */
    code?: string;
    /** Emit the standardised `RateLimit-*` headers. Defaults to `true`. */
    standardHeaders?: boolean;
}
/**
 * Adapter that keeps `hono-rate-limiter` as the counter while reusing this
 * package's client-IP resolution and error envelope.
 *
 * Use {@link createRateLimitMiddleware} when an exact remaining-window
 * `Retry-After` value is required; `hono-rate-limiter` reports the reset time
 * of its fixed window instead.
 */
export declare function createHonoRateLimiter(options: HonoRateLimiterAdapterOptions): MiddlewareHandler;
//# sourceMappingURL=rate-limit.d.ts.map