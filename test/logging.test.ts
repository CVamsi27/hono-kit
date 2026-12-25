import assert from "node:assert/strict";
import { Writable } from "node:stream";
import { describe, it } from "node:test";
import { Hono } from "hono";
import { pino } from "pino";
import { createRequestLogger, type RequestLoggerEnv } from "../src/index.ts";

function createCapture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, callback) {
      lines.push(chunk.toString());
      callback();
    },
  });
  return { lines, logger: pino({ name: "test-app", level: "info" }, stream) };
}

describe("hono-kit structured logging", () => {
  it("logs method, path, status and duration correlated by request id", async () => {
    const { lines, logger } = createCapture();
    const { middleware } = createRequestLogger({ name: "test-app", logger });

    const app = new Hono<RequestLoggerEnv>();
    app.use(middleware);
    app.get("/api/patients", (c) => c.json({ ok: true }));

    const res = await app.request("/api/patients", {
      headers: { "x-request-id": "req-123" },
    });

    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-request-id"), "req-123");

    assert.equal(lines.length, 1);
    const entry = JSON.parse(lines[0] ?? "{}") as {
      requestId: string;
      method: string;
      path: string;
      status: number;
      durationMs: number;
      msg: string;
    };
    assert.equal(entry.requestId, "req-123");
    assert.equal(entry.method, "GET");
    assert.equal(entry.path, "/api/patients");
    assert.equal(entry.status, 200);
    assert.equal(typeof entry.durationMs, "number");
    assert.ok(entry.durationMs >= 0);
  });

  it("generates a request id when the header is absent", async () => {
    const { lines, logger } = createCapture();
    const { middleware } = createRequestLogger({ name: "test-app", logger });

    const app = new Hono<RequestLoggerEnv>();
    app.use(middleware);
    app.get("/healthz", (c) => c.json({ ok: true }));

    const res = await app.request("/healthz");
    const requestId = res.headers.get("x-request-id");

    assert.ok(requestId);
    assert.equal(requestId?.length, 36);
    const entry = JSON.parse(lines[0] ?? "{}") as { requestId: string };
    assert.equal(entry.requestId, requestId);
  });

  it("exposes the logger and the request id on the context", async () => {
    const { logger } = createCapture();
    const { middleware } = createRequestLogger({ name: "test-app", logger });

    const app = new Hono<RequestLoggerEnv>();
    app.use(middleware);
    app.get("/healthz", (c) =>
      c.json({
        requestId: c.get("requestId"),
        hasLogger: typeof c.get("logger").info === "function",
      }),
    );

    const res = await app.request("/healthz");
    const body = (await res.json()) as { requestId: string; hasLogger: boolean };
    assert.ok(body.requestId);
    assert.equal(body.hasLogger, true);
  });
});
