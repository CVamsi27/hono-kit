import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import { z } from "zod";
import { zJson, zParams, zQuery } from "../src/index.ts";

const patientSchema = z.object({
  name: z.string().min(1),
  age: z.number().int().min(0).max(130),
});

function jsonRequest(path: string, body: string) {
  return new Request(`http://localhost${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

describe("hono-kit request validation", () => {
  it("passes a valid body through and exposes it via c.req.valid('json')", async () => {
    const app = new Hono();
    app.post("/api/patients", zJson(patientSchema), (c) => {
      const body = c.req.valid("json");
      return c.json({ received: body });
    });

    const res = await app.request(
      jsonRequest("/api/patients", JSON.stringify({ name: "Asha", age: 42 })),
    );

    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { received: { name: "Asha", age: 42 } });
  });

  it("returns { error, code, details } with HTTP 400 for an invalid body", async () => {
    const app = new Hono();
    app.post("/api/patients", zJson(patientSchema), (c) => {
      const body = c.req.valid("json");
      return c.json({ received: body });
    });

    const res = await app.request(
      jsonRequest("/api/patients", JSON.stringify({ name: "", age: 999 })),
    );

    assert.equal(res.status, 400);
    const body = (await res.json()) as {
      error: string;
      code: string;
      details: { path: string; message: string; code: string }[];
    };
    assert.equal(body.error, "Invalid request body");
    assert.equal(body.code, "VALIDATION_ERROR");
    assert.ok(Array.isArray(body.details));
    assert.equal(body.details.length, 2);
    assert.deepEqual(
      body.details.map((detail) => detail.path).sort(),
      ["age", "name"],
    );
    for (const detail of body.details) {
      assert.equal(typeof detail.message, "string");
      assert.equal(typeof detail.code, "string");
    }
  });

  it("returns HTTP 400 for malformed JSON instead of a 500", async () => {
    const app = new Hono();
    app.post("/api/patients", zJson(patientSchema), (c) => {
      return c.json({ received: c.req.valid("json") });
    });

    const res = await app.request(jsonRequest("/api/patients", "{not-json"));

    assert.equal(res.status, 400);
    const body = (await res.json()) as { error: string; code: string };
    assert.equal(body.error, "Invalid JSON body");
    assert.equal(body.code, "INVALID_JSON");
  });

  it("validates query parameters", async () => {
    const app = new Hono();
    app.get(
      "/api/patients",
      zQuery(z.object({ limit: z.coerce.number().int().min(1).max(100) })),
      (c) => {
        return c.json({ limit: c.req.valid("query").limit });
      },
    );

    const ok = await app.request("/api/patients?limit=10");
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { limit: 10 });

    const bad = await app.request("/api/patients?limit=999");
    assert.equal(bad.status, 400);
    const body = (await bad.json()) as { error: string; code: string };
    assert.equal(body.error, "Invalid query parameters");
    assert.equal(body.code, "VALIDATION_ERROR");
  });

  it("validates path parameters", async () => {
    const app = new Hono();
    app.get(
      "/api/rx/:token",
      zParams(z.object({ token: z.string().min(8) })),
      (c) => {
        return c.json({ token: c.req.valid("param").token });
      },
    );

    const ok = await app.request("/api/rx/abcdefgh");
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { token: "abcdefgh" });

    const bad = await app.request("/api/rx/short");
    assert.equal(bad.status, 400);
    const body = (await bad.json()) as { error: string; code: string };
    assert.equal(body.error, "Invalid path parameters");
  });
});
