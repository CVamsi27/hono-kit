import { rateLimiter } from "hono-rate-limiter";
export const DEFAULT_RATE_LIMIT_CODE = "RATE_LIMITED";
export const DEFAULT_RATE_LIMIT_MESSAGE = "Too many requests. Please retry shortly.";
/**
 * Resolve the client IP address.
 *
 * Honours `cf-connecting-ip` first (Cloudflare), then the left-most entry of
 * `x-forwarded-for`, and finally falls back to `local`.
 *
 * @see clinicflow/src/server/app.ts (`resolveClientIp`)
 */
export function resolveClientIp(c) {
    const cfIp = c.req.header("cf-connecting-ip")?.trim();
    if (cfIp)
        return cfIp;
    const xff = c.req.header("x-forwarded-for")?.split(",")[0]?.trim();
    if (xff)
        return xff;
    return "local";
}
/**
 * Create an in-memory sliding-window rate limiter.
 *
 * Replaces the hand-rolled `createSlidingWindowRateLimiter` helpers that were
 * duplicated across the portfolio. The clock is injectable so tests are
 * deterministic.
 */
export function createSlidingWindowLimiter(options) {
    const maxRequests = Math.max(1, Math.floor(options.maxRequests));
    const windowMs = Math.max(1, Math.floor(options.windowMs));
    const maxKeys = Math.max(1, Math.floor(options.maxKeys ?? 1000));
    const now = options.now ??
        (options.nowProvider
            ? () => options.nowProvider().getTime()
            : () => Date.now());
    const buckets = new Map();
    return {
        check(key) {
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
                const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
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
        reset(key) {
            if (key === undefined) {
                buckets.clear();
                return;
            }
            buckets.delete(key);
        },
    };
}
/**
 * Sliding-window rate limiting middleware.
 *
 * Returns HTTP 429 with a `Retry-After` header and a
 * `{ error, code, retryAfterSeconds, details }` body.
 */
export function createRateLimitMiddleware(options) {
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
        const body = {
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
/**
 * Adapter that keeps `hono-rate-limiter` as the counter while reusing this
 * package's client-IP resolution and error envelope.
 *
 * Use {@link createRateLimitMiddleware} when an exact remaining-window
 * `Retry-After` value is required; `hono-rate-limiter` reports the reset time
 * of its fixed window instead.
 */
export function createHonoRateLimiter(options) {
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
            const info = c.get("rateLimit");
            const retryAfterSeconds = info?.resetTime
                ? Math.max(1, Math.ceil((info.resetTime.getTime() - Date.now()) / 1000))
                : Math.max(1, Math.ceil(options.windowMs / 1000));
            if (!c.res.headers.get("Retry-After")) {
                c.header("Retry-After", String(retryAfterSeconds));
            }
            return c.json({
                error: message,
                code,
                retryAfterSeconds,
                details: {
                    limit: info?.limit ?? options.maxRequests,
                    windowMs: options.windowMs,
                    remaining: info?.remaining ?? 0,
                },
            }, 429);
        },
    });
}
//# sourceMappingURL=rate-limit.js.map