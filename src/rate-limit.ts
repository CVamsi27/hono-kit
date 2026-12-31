import { rateLimiter } from "hono-rate-limiter";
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

export type RateLimitDecision =
  | { allowed: true; limit: number; remaining: number; resetAt: number }
  | {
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

export const DEFAULT_RATE_LIMIT_CODE = "RATE_LIMITED";
export const DEFAULT_RATE_LIMIT_MESSAGE =
  "Too many requests. Please retry shortly.";

/**
 * Resolve the client IP address.
 *
 * Honours `cf-connecting-ip` first (Cloudflare), then the left-most entry of
 * `x-forwarded-for`, and finally falls back to `local`.
 *
 * @see clinicflow/src/server/app.ts (`resolveClientIp`)
 */
export function resolveClientIp(c: Context): string {
  const cfIp = c.req.header("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const xff = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  return "local";
}

/**
 * Create an in-memory sliding-window rate limiter.
 *
 * Replaces the hand-rolled `createSlidingWindowRateLimiter` helpers that were
 * duplicated across the portfolio. The clock is injectable so tests are
 * deterministic.
 */
export function createSlidingWindowLimiter(
  options: RateLimiterOptions,
): SlidingWindowLimiter {
  const maxRequests = Math.max(1, Math.floor(options.maxRequests));
  const windowMs = Math.max(1, Math.floor(options.windowMs));
  const maxKeys = Math.max(1, Math.floor(options.maxKeys ?? 1000));
  const now =
    options.now ??
    (options.nowProvider
      ? () => (options.nowProvider!() as Date).getTime()
      : () => Date.now());

  const buckets = new Map<string, number[]>();

  return {
    check(key: string): RateLimitDecision {
      const nowMs = now();
      const cutoff = nowMs - windowMs;

      if (buckets.size > maxKeys) {
        for (const [bucketKey, timestamps] of buckets) {
          const last = timestamps[timestamps.length - 1];
          if (last === undefined || last <= cutoff) {
            buckets.delete(bucketKey);
          }
        }
      }

      const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);

      if (recent.length >= maxRequests) {
        const oldest = recent[0] ?? nowMs;
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldest + windowMs - nowMs) / 1000),
        );
        buckets.set(key, recent);
        return {
          allowed: false,
          limit: maxRequests,
          remaining: 0,
          retryAfterSeconds,
          resetAt: oldest + windowMs,
        };
      }

      recent.push(nowMs);
      buckets.set(key, recent);
      return {
        allowed: true,
        limit: maxRequests,
        remaining: maxRequests - recent.length,
        resetAt: nowMs + windowMs,
      };
    },

    reset(key?: string): void {
      if (key === undefined) {
        buckets.clear();
        return;
      }
      buckets.delete(key);
    },
  };
}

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
export function createRateLimitMiddleware(
  options: RateLimitMiddlewareOptions,
): MiddlewareHandler {
  const limiter = options.limiter ?? createSlidingWindowLimiter(options);
  const keyGenerator = options.keyGenerator ?? resolveClientIp;
  const message = options.message ?? DEFAULT_RATE_LIMIT_MESSAGE;
  const code = options.code ?? DEFAULT_RATE_LIMIT_CODE;
  const standardHeaders = options.standardHeaders ?? true;
  const windowMs = Math.max(1, Math.floor(options.windowMs));

  return async (c, next) => {
    const decision = limiter.check(keyGenerator(c));

    if (decision.allowed) {
      if (standardHeaders) {
        c.header("X-RateLimit-Limit", String(decision.limit));
        c.header("X-RateLimit-Remaining", String(decision.remaining));
      }
      await next();
      return;
    }

    c.header("Retry-After", String(decision.retryAfterSeconds));
    if (standardHeaders) {
      c.header("X-RateLimit-Limit", String(decision.limit));
      c.header("X-RateLimit-Remaining", "0");
    }

    const body: RateLimitErrorBody = {
      error: message,
      code,
      retryAfterSeconds: decision.retryAfterSeconds,
      details: {
        limit: decision.limit,
        windowMs,
        remaining: 0,
      },
    };
    return c.json(body, 429);
  };
}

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
export function createHonoRateLimiter(
  options: HonoRateLimiterAdapterOptions,
): MiddlewareHandler {
  const message = options.message ?? DEFAULT_RATE_LIMIT_MESSAGE;
  const code = options.code ?? DEFAULT_RATE_LIMIT_CODE;
  const keyGenerator = options.keyGenerator ?? resolveClientIp;
  const standardHeaders = options.standardHeaders ?? true;

  return rateLimiter({
    windowMs: Math.max(1, Math.floor(options.windowMs)),
    limit: Math.max(1, Math.floor(options.maxRequests)),
    standardHeaders,
    keyGenerator: (c) => keyGenerator(c),
    handler: (c) => {
      const info = c.get("rateLimit") as
        | { limit?: number; remaining?: number; resetTime?: Date }
        | undefined;

      const retryAfterSeconds = info?.resetTime
        ? Math.max(
            1,
            Math.ceil((info.resetTime.getTime() - Date.now()) / 1000),
          )
        : Math.max(1, Math.ceil(options.windowMs / 1000));

      if (!c.res.headers.get("Retry-After")) {
        c.header("Retry-After", String(retryAfterSeconds));
      }

      return c.json(
        {
          error: message,
          code,
          retryAfterSeconds,
          details: {
            limit: info?.limit ?? options.maxRequests,
            windowMs: options.windowMs,
            remaining: info?.remaining ?? 0,
          },
        },
        429,
      );
    },
  });
}
