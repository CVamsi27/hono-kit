import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import {
  createRateLimitMiddleware,
  createSlidingWindowLimiter,
  resolveClientIp,
} from "../src/index.ts";

const WINDOW_MS = 60_000;

function buildApp(now: () => number) {
  const limiter = createSlidingWindowLimiter({
    maxRequests: 2,
    windowMs: WINDOW_MS,
    now,
  });
  const app = new Hono();
  app.use("*", createRateLimitMiddleware({ limiter, maxRequests: 2, windowMs: WINDOW_MS }));
  app.get("/api/rx/:token", (c) => c.json({ ok: true }));
  return app;
}

describe("hono-kit rate limiting", () => {
  it("allows up to the limit and then blocks with a Retry-After header", async () => {
    let nowMs = Date.parse("2026-12-07T06:00:00.000Z");
    const app = buildApp(() => nowMs);
    const headers = { "X-Forwarded-For": "203.0.113.42" };

    const first = await app.request("/api/rx/abc", { headers });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get("X-RateLimit-Remaining"), "1");

    const second = await app.request("/api/rx/abc", { headers });
    assert.equal(second.status, 200);
    assert.equal(second.headers.get("X-RateLimit-Remaining"), "0");

    const blocked = await app.request("/api/rx/abc", { headers });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("Retry-After"), "60");
    assert.equal(blocked.headers.get("X-RateLimit-Remaining"), "0");

    const body = (await blocked.json()) as {
      error: string;
      code: string;
      retryAfterSeconds: number;
      details: { limit: number; windowMs: number; remaining: number };
    };
    assert.equal(body.code, "RATE_LIMITED");
    assert.equal(body.retryAfterSeconds, 60);
    assert.equal(body.details.limit, 2);
    assert.equal(body.details.windowMs, WINDOW_MS);
    assert.equal(body.details.remaining, 0);
  });

  it("uses the injected clock so the window can be reopened deterministically", async () => {
    let nowMs = Date.parse("2026-12-07T06:00:00.000Z");
    const app = buildApp(() => nowMs);
    const headers = { "X-Forwarded-For": "203.0.113.42" };

    await app.request("/api/rx/abc", { headers });
    await app.request("/api/rx/abc", { headers });
    assert.equal((await app.request("/api/rx/abc", { headers })).status, 429);

    // One second before the window closes the request is still blocked.
    nowMs += WINDOW_MS - 1_000;
    const stillBlocked = await app.request("/api/rx/abc", { headers });
    assert.equal(stillBlocked.status, 429);
    assert.equal(stillBlocked.headers.get("Retry-After"), "1");

    // Once the window has elapsed the client is served again.
    nowMs += 1_000;
    const allowed = await app.request("/api/rx/abc", { headers });
    assert.equal(allowed.status, 200);
  });

  it("keeps separate buckets per client IP", async () => {
    let nowMs = Date.parse("2026-12-07T06:00:00.000Z");
    const app = buildApp(() => nowMs);

    const a = { "X-Forwarded-For": "203.0.113.42" };
    const b = { "X-Forwarded-For": "198.51.100.7" };

    await app.request("/api/rx/abc", { headers: a });
    await app.request("/api/rx/abc", { headers: a });
    assert.equal((await app.request("/api/rx/abc", { headers: a })).status, 429);
    assert.equal((await app.request("/api/rx/abc", { headers: b })).status, 200);
  });

  it("prefers cf-connecting-ip over x-forwarded-for", async () => {
    const app = new Hono();
    app.get("/ip", (c) => c.json({ ip: resolveClientIp(c) }));

    const viaCloudflare = await app.request("/ip", {
      headers: {
        "CF-Connecting-IP": "203.0.113.9",
        "X-Forwarded-For": "198.51.100.1, 10.0.0.1",
      },
    });
    assert.deepEqual(await viaCloudflare.json(), { ip: "203.0.113.9" });

    const viaProxy = await app.request("/ip", {
      headers: { "X-Forwarded-For": "198.51.100.1, 10.0.0.1" },
    });
    assert.deepEqual(await viaProxy.json(), { ip: "198.51.100.1" });

    const local = await app.request("/ip");
    assert.deepEqual(await local.json(), { ip: "local" });
  });
});

it("keeps hits at epoch zero when pruning and expires at the exact window boundary", () => {
  let clock = 0;
  const limiter = createSlidingWindowLimiter({
    maxRequests: 1, maxKeys: 1, windowMs: 1500, now: () => clock,
  });
  limiter.check("first");
  limiter.check("second");
  clock = 499;
  assert.deepEqual(limiter.check("first"), {
    allowed: false, remaining: 0, retryAfterSeconds: 2, resetAt: 1500, limit: 1,
  });
  clock = 500;
  assert.equal(limiter.check("second").allowed, false);
  clock = 1500;
  assert.equal(limiter.check("first").allowed, true);
});
