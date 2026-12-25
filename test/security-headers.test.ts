import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import {
  DEFAULT_CONTENT_SECURITY_POLICY,
  DEFAULT_SECURITY_HEADERS,
  RX_SECURITY_HEADERS,
  applySecurityHeaders,
  createSecurityHeaders,
  resolveSecurityHeaders,
} from "../src/index.ts";

describe("hono-kit security headers", () => {
  it("reproduces the clinicflow RX_SECURITY_HEADERS set exactly", async () => {
    const app = new Hono();
    app.use("*", createSecurityHeaders({ headers: RX_SECURITY_HEADERS }));
    app.get("/rx/abc", (c) => c.text("ok"));

    const res = await app.request("/rx/abc");

    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
    assert.equal(res.headers.get("X-Robots-Tag"), "noindex, nofollow");
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  });

  it("exposes the clinicflow header set unchanged", () => {
    assert.deepEqual({ ...RX_SECURITY_HEADERS }, {
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "Cache-Control": "no-store",
    });
  });

  it("ships a default header set including a content security policy", async () => {
    const app = new Hono();
    app.use("*", createSecurityHeaders());
    app.get("/api/patients", (c) => c.json({ ok: true }));

    const res = await app.request("/api/patients");

    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");
    assert.equal(res.headers.get("X-Frame-Options"), "DENY");
    assert.equal(
      res.headers.get("Content-Security-Policy"),
      DEFAULT_CONTENT_SECURITY_POLICY,
    );
    assert.equal(
      res.headers.get("Content-Security-Policy"),
      DEFAULT_SECURITY_HEADERS["Content-Security-Policy"],
    );
  });

  it("allows overrides and a custom content security policy", async () => {
    const app = new Hono();
    app.use(
      "*",
      createSecurityHeaders({
        headers: RX_SECURITY_HEADERS,
        overrides: { "Cache-Control": "no-cache" },
        contentSecurityPolicy: "default-src 'none'",
      }),
    );
    app.get("/rx/abc", (c) => c.text("ok"));

    const res = await app.request("/rx/abc");

    assert.equal(res.headers.get("Cache-Control"), "no-cache");
    assert.equal(res.headers.get("Content-Security-Policy"), "default-src 'none'");
    assert.equal(res.headers.get("Referrer-Policy"), "no-referrer");
  });

  it("can drop the content security policy entirely", () => {
    const headers = resolveSecurityHeaders({
      headers: RX_SECURITY_HEADERS,
      contentSecurityPolicy: false,
    });
    assert.equal("Content-Security-Policy" in headers, false);
  });

  it("skips excluded paths", async () => {
    const app = new Hono();
    app.use(
      "*",
      createSecurityHeaders({
        headers: RX_SECURITY_HEADERS,
        exclude: (path) => path === "/healthz",
      }),
    );
    app.get("/healthz", (c) => c.json({ ok: true }));

    const res = await app.request("/healthz");
    assert.equal(res.headers.get("Cache-Control"), null);
  });

  it("can apply headers directly to a context", async () => {
    const app = new Hono();
    app.get("/rx/abc", (c) => {
      applySecurityHeaders(c, RX_SECURITY_HEADERS);
      return c.text("ok");
    });

    const res = await app.request("/rx/abc");
    assert.equal(res.headers.get("X-Robots-Tag"), "noindex, nofollow");
  });
});
