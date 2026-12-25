import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Hono } from "hono";
import { Webhook } from "standardwebhooks";
import {
  WEBHOOK_PROFILES,
  computeHmacSignature,
  createWebhookVerifier,
  verifyHmacSignature,
  verifyStandardWebhook,
} from "../src/index.ts";

const SECRET = "whatsapp-app-secret";
const RAW_BODY = JSON.stringify({ object: "whatsapp_business_account", event: "messages" });

describe("hono-kit webhook verification", () => {
  it("accepts a valid Meta style signature", () => {
    const signature = `sha256=${computeHmacSignature(RAW_BODY, SECRET)}`;

    const result = verifyHmacSignature(RAW_BODY, signature, SECRET, {
      ...WEBHOOK_PROFILES.meta,
    });

    assert.equal(result.valid, true);
  });

  it("rejects a tampered body", () => {
    const signature = `sha256=${computeHmacSignature(RAW_BODY, SECRET)}`;
    const tampered = `${RAW_BODY} `;

    const result = verifyHmacSignature(tampered, signature, SECRET, {
      ...WEBHOOK_PROFILES.meta,
    });

    assert.equal(result.valid, false);
    assert.equal(result.reason, "Signature mismatch");
  });

  it("rejects a signature produced with a different secret", () => {
    const signature = `sha256=${computeHmacSignature(RAW_BODY, "other-secret")}`;

    const result = verifyHmacSignature(RAW_BODY, signature, SECRET, {
      ...WEBHOOK_PROFILES.meta,
    });

    assert.equal(result.valid, false);
  });

  it("rejects a missing signature header", () => {
    const result = verifyHmacSignature(RAW_BODY, undefined, SECRET, {
      ...WEBHOOK_PROFILES.meta,
    });

    assert.equal(result.valid, false);
    assert.equal(result.reason, "Missing signature header");
  });

  it("accepts a valid Stripe style signature and rejects an expired timestamp", () => {
    const timestamp = 1_765_000_000;
    const signature = computeHmacSignature(`${timestamp}.${RAW_BODY}`, SECRET);
    const header = `t=${timestamp},v1=${signature}`;

    const fresh = verifyHmacSignature(RAW_BODY, header, SECRET, {
      ...WEBHOOK_PROFILES.stripe,
      now: () => timestamp + 10,
    });
    assert.equal(fresh.valid, true);
    assert.equal(fresh.timestamp, timestamp);

    const expired = verifyHmacSignature(RAW_BODY, header, SECRET, {
      ...WEBHOOK_PROFILES.stripe,
      now: () => timestamp + 3_600,
    });
    assert.equal(expired.valid, false);
    assert.equal(expired.reason, "Signature timestamp outside tolerance window");
    assert.equal(expired.timestamp, timestamp);
  });

  it("verifies a standardwebhooks envelope", () => {
    const secret = Buffer.from("standard-secret").toString("base64");
    const payload = JSON.stringify({ id: "evt_1", type: "invoice.paid" });
    const signature = new Webhook(secret).sign("msg_1", new Date(), payload);

    const ok = verifyStandardWebhook(
      payload,
      {
        "webhook-id": "msg_1",
        "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
        "webhook-signature": signature,
      },
      secret,
    );
    assert.equal(ok.valid, true);
    assert.deepEqual(ok.payload, { id: "evt_1", type: "invoice.paid" });

    const tampered = verifyStandardWebhook(
      `${payload} `,
      {
        "webhook-id": "msg_1",
        "webhook-timestamp": String(Math.floor(Date.now() / 1000)),
        "webhook-signature": signature,
      },
      secret,
    );
    assert.equal(tampered.valid, false);
  });

  it("rejects a standardwebhooks envelope with a stale timestamp", () => {
    const secret = Buffer.from("standard-secret").toString("base64");
    const payload = JSON.stringify({ id: "evt_1" });
    const oldTimestamp = Math.floor(Date.now() / 1000) - 3_600;
    const signature = new Webhook(secret).sign(
      "msg_1",
      new Date(oldTimestamp * 1000),
      payload,
    );

    const result = verifyStandardWebhook(
      payload,
      {
        "webhook-id": "msg_1",
        "webhook-timestamp": String(oldTimestamp),
        "webhook-signature": signature,
      },
      secret,
    );

    assert.equal(result.valid, false);
    assert.match(result.reason ?? "", /timestamp/i);
  });

  it("verifies a webhook through the middleware and exposes the raw body", async () => {
    const app = new Hono();
    app.post(
      "/api/webhooks/whatsapp",
      createWebhookVerifier({ secret: SECRET, profile: "meta" }),
      (c) => {
        const raw = c.get("webhookRawBody");
        const payload = c.get("webhookPayload") as { event: string };
        return c.json({ rawLength: raw.length, event: payload.event });
      },
    );

    const signature = `sha256=${computeHmacSignature(RAW_BODY, SECRET)}`;

    const ok = await app.request("/api/webhooks/whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-hub-signature-256": signature,
      },
      body: RAW_BODY,
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), {
      rawLength: RAW_BODY.length,
      event: "messages",
    });

    const rejected = await app.request("/api/webhooks/whatsapp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-hub-signature-256": signature,
      },
      body: `${RAW_BODY} `,
    });
    assert.equal(rejected.status, 401);
    const body = (await rejected.json()) as { code: string };
    assert.equal(body.code, "INVALID_WEBHOOK_SIGNATURE");
  });
});
