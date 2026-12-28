# @veillelabs/hono-kit

Reusable HTTP middleware for the Veille Labs Hono app portfolio: **request
validation, rate limiting, structured logging, security headers and webhook
signature verification** — one dependency instead of the same hand-rolled code
in every app.

Every capability in this package replaces code that currently exists in seven
sibling repos (`clinicflow`, `scopelock`, `hookledger`, `revpulse`, `payparity`,
`templateguard`, `claimguard`).

---

## Install

The install command below pins a GitHub snapshot with compiled files. It does
not include changes made after that commit. To test the current checkout, run
`npm ci && npm run build && npm pack` here, then install the resulting tarball
in your project.

```bash
npm install https://codeload.github.com/CVamsi27/hono-kit/tar.gz/59ec7687e57aa0aadf4ecf8665ab301907fea57a zod
```

`hono` is a peer dependency (`>=4.11.2 <5`).

> **Compatibility note.** `@hono/zod-validator@0.9.2` declares
> `peer hono >=4.11.2`, and `hono-rate-limiter@0.5.5` declares
> `peer hono ^4.10.8 || ^5.0.0`. The portfolio apps currently pin `hono`
> `^4.7.6` / `^4.7.10`, so **bump `hono` to `^4.13.x` in the app before
> installing this package** — otherwise npm fails with `ERESOLVE`. The bump is
> API-compatible with the `Hono`, `Context` and `hono/cookie` usage in those
> apps.

`zod` is a regular dependency of this package, but add it to your app's
`dependencies` as well: your route schemas import `zod` directly, and you want
both to resolve to the same instance.

---

## What it replaces

| Gap in the portfolio today | Replacement |
| --- | --- |
| 24 sites do `req.json()` then cast to `Record<string, unknown>` and validate field by field | `zJson` / `zQuery` / `zParams` |
| 24 hand-rolled HMAC verification sites across 6 repos | `verifyHmacSignature`, `verifyStandardWebhook` |
| 51 `console.*` calls, no structured logging | `createRequestLogger` |
| Hand-rolled 429 handling in clinicflow and scopelock | `createRateLimitMiddleware` |
| Hand-rolled security headers | `createSecurityHeaders` |

---

## 1. Request validation

Zod-backed JSON body validation with a single error shape:
`{ error, code, details }` and HTTP 400.

**Before** — `clinicflow/src/server/app.ts`:

```ts
app.patch("/api/clinic", async (c) => {
  let body: Record<string, unknown>;
  try {
    body = (await c.req.json()) as Record<string, unknown>;
  } catch {
    return c.json({ error: "Invalid JSON body" }, 400);
  }

  const patch: Parameters<typeof updateClinicSettings>[1] = {};

  if (body.clinicName !== undefined) {
    const val = sanitizeText(body.clinicName, 120);
    if (!val) return c.json({ error: "clinicName cannot be empty" }, 400);
    patch.clinicName = val;
  }
  if (body.quietHoursStartIst !== undefined) {
    const start = Number(body.quietHoursStartIst);
    if (!Number.isInteger(start) || start < 0 || start > 23) {
      return c.json(
        { error: "quietHoursStartIst must be an integer between 0 and 23" },
        400,
      );
    }
    patch.quietHoursStartIst = start;
  }
  // ... one `if` block per field
});
```

**After**:

```ts
import { zJson } from "@veillelabs/hono-kit";
import { z } from "zod";

const clinicPatchSchema = z.object({
  clinicName: z.string().trim().min(1).max(120).optional(),
  quietHoursStartIst: z.number().int().min(0).max(23).optional(),
});

app.patch("/api/clinic", zJson(clinicPatchSchema), (c) => {
  const patch = c.req.valid("json"); // typed, no casts
  return c.json({ clinic: updateClinicSettings(db, patch, getNow().toISOString()) });
});
```

A failed validation returns:

```json
{
  "error": "Invalid request body",
  "code": "VALIDATION_ERROR",
  "details": [
    { "path": "clinicName", "message": "Too small: expected string to have >=1 characters", "code": "too_small" }
  ]
}
```

Malformed JSON is reported with the same envelope (`code: "INVALID_JSON"`)
instead of a 500.

`zQuery` and `zParams` do the same for query strings and path parameters.

---

## 2. Rate limiting

An in-memory sliding-window limiter with an injectable clock, Cloudflare-aware
client-IP resolution and a `Retry-After` header on 429.

**Before** — `clinicflow/src/server/app.ts`:

```ts
function createSlidingWindowRateLimiter(config: {
  maxRequests: number;
  windowMs: number;
  getNow: () => Date;
}) {
  const buckets = new Map<string, number[]>();
  return (key: string): { allowed: true } | { allowed: false; retryAfterSeconds: number } => {
    const nowMs = config.getNow().getTime();
    const cutoff = nowMs - config.windowMs;
    // ... bucket bookkeeping, eviction, retry-after maths
  };
}

const enforceRxRateLimit = (c: Context): Response | null => {
  const decision = checkRxRateLimit(resolveClientIp(c));
  if (decision.allowed) return null;
  applyRxSecurityHeaders(c);
  c.header("Retry-After", String(decision.retryAfterSeconds));
  return c.json(
    {
      error: "Too many prescription portal requests. Please retry shortly.",
      code: "RATE_LIMITED",
      retryAfterSeconds: decision.retryAfterSeconds,
    },
    429,
  );
};
```

**After**:

```ts
import { createRateLimitMiddleware } from "@veillelabs/hono-kit";

app.use(
  "/api/rx/*",
  createRateLimitMiddleware({
    maxRequests: 60,
    windowMs: 60_000,
    message: "Too many prescription portal requests. Please retry shortly.",
  }),
);
```

The client IP is resolved from `cf-connecting-ip`, then the left-most
`x-forwarded-for` entry, then `local`.

Tests get a deterministic clock:

```ts
let nowMs = Date.parse("2026-12-07T06:00:00.000Z");
const limiter = createSlidingWindowLimiter({
  maxRequests: 2,
  windowMs: 60_000,
  now: () => nowMs, // or nowProvider: () => new Date(nowMs)
});
```

An adapter is included for apps that prefer `hono-rate-limiter` as the
counter, while keeping this package's IP resolution and error envelope:

```ts
import { createHonoRateLimiter } from "@veillelabs/hono-kit";

app.use("/api/*", createHonoRateLimiter({ maxRequests: 60, windowMs: 60_000 }));
```

---

## 3. Structured logging

Pino logger with request-id correlation. One log line per request with the
method, path, status and duration.

**Before** — `clinicflow/src/server/index.ts`:

```ts
console.error(
  "[clinicflow] Refusing to start in production without CLINICFLOW_API_KEY ...",
);
console.log(
  `ClinicFlow listening on http://${hostname}:${info.port}`,
);
console.log(`\n[clinicflow] Received ${signal}, shutting down...`);
```

**After**:

```ts
import { createRequestLogger } from "@veillelabs/hono-kit";

export function createApp(options: AppOptions): Hono {
  const { logger, middleware } = createRequestLogger({
    name: "clinicflow",
    level: process.env.LOG_LEVEL ?? "info",
    redact: ["req.headers.authorization"],
  });

  const app = new Hono();
  app.use(middleware);

  app.get("/healthz", (c) => {
    c.get("logger").info("health check"); // correlated by request id
    return c.json({ ok: true });
  });
}
```

Each request emits:

```json
{
  "level": 30,
  "time": 1798000000000,
  "name": "clinicflow",
  "requestId": "0f2c…",
  "method": "GET",
  "path": "/api/patients",
  "status": 200,
  "durationMs": 3.42,
  "msg": "request completed"
}
```

The incoming `x-request-id` header is reused when present and echoed back on
the response.

**pino is a required direct dependency** of this package (not an optional
peer) — the logger types are part of the public API.

---

## 4. Security headers

**Before** — `clinicflow/src/server/static.ts`:

```ts
export const RX_SECURITY_HEADERS: Record<string, string> = {
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
  "Cache-Control": "no-store",
};

// ... and in app.ts
function applyRxSecurityHeaders(c: Context): void {
  for (const [k, v] of Object.entries(RX_SECURITY_HEADERS)) {
    c.header(k, v);
  }
}
```

**After**:

```ts
import {
  RX_SECURITY_HEADERS,
  createSecurityHeaders,
} from "@veillelabs/hono-kit";

// Same three headers as before, applied to every response.
app.use("*", createSecurityHeaders({ headers: RX_SECURITY_HEADERS }));

// Or the broader default set (adds nosniff, frame options and a CSP).
app.use("*", createSecurityHeaders());
```

`RX_SECURITY_HEADERS` is exported unchanged, so the prescription portal keeps
its exact header set. Overrides and a custom CSP are supported:

```ts
createSecurityHeaders({
  headers: RX_SECURITY_HEADERS,
  overrides: { "Cache-Control": "no-cache" },
  contentSecurityPolicy: "default-src 'self'; frame-ancestors 'none'",
});
```

For routes that build their own `Response` (the Rx PDF in clinicflow), use
`applySecurityHeaders(c, RX_SECURITY_HEADERS)` or spread the exported record
into the response headers.

---

## 5. Webhook signature verification

Provider-agnostic HMAC verification with constant-time comparison, plus an
adapter for the standard `webhook-id` / `webhook-timestamp` /
`webhook-signature` envelope.

**Before** — `clinicflow/src/server/whatsapp.ts`:

```ts
export function verifyMetaWebhookSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  appSecret: string,
): boolean {
  if (!signatureHeader || !appSecret) return false;
  const prefix = "sha256=";
  if (!signatureHeader.startsWith(prefix)) return false;

  const receivedHex = signatureHeader.slice(prefix.length).trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(receivedHex)) return false;

  const expectedHex = crypto
    .createHmac("sha256", appSecret)
    .update(rawBody, "utf8")
    .digest("hex");

  return crypto.timingSafeEqual(
    Buffer.from(receivedHex, "hex"),
    Buffer.from(expectedHex, "hex"),
  );
}
```

**After**:

```ts
import {
  WEBHOOK_PROFILES,
  computeHmacSignature,
  verifyHmacSignature,
  createWebhookVerifier,
} from "@veillelabs/hono-kit";

const result = verifyHmacSignature(rawBody, signatureHeader, appSecret, {
  ...WEBHOOK_PROFILES.meta,
});
if (!result.valid) {
  return c.json({ error: "Invalid X-Hub-Signature-256" }, 401);
}
```

Or use the middleware, which reads the raw body, verifies it and puts the
payload on the context:

```ts
app.post(
  "/api/webhooks/whatsapp",
  createWebhookVerifier({ secret: whatsappConfig.appSecret!, profile: "meta" }),
  (c) => {
    const payload = c.get("webhookPayload");
    const rawBody = c.get("webhookRawBody");
    return c.json({ ok: true });
  },
);
```

Ready-made profiles: `meta` (`sha256=<hex>`), `razorpay` (bare hex), `stripe`
(`t=<ts>,v1=<hex>` over `<ts>.<rawBody>`), `paddle` (`ts=<ts>;h1=<hex>` over
`<ts>:<rawBody>`).

For providers using the standard envelope:

```ts
createWebhookVerifier({
  secret: process.env.WEBHOOK_SECRET!,
  standard: true,
  standardFormat: "raw", // omit for base64 (`whsec_`) secrets
});
```

> **Always verify the raw body.** Both helpers take the exact request bytes.
> Never pass a re-serialised object — `JSON.stringify(JSON.parse(raw))` is not
> guaranteed to reproduce the bytes the provider signed.

---

## Adopting in a Hono app

The sibling apps share the same shape: a `createApp(options)` factory in
`src/server/app.ts`, an entrypoint in `src/server/index.ts`, and a React
client. Adoption is the same four steps in each of them.

**1. Install and bump hono.**

```bash
npm install https://codeload.github.com/CVamsi27/hono-kit/tar.gz/59ec7687e57aa0aadf4ecf8665ab301907fea57a zod
npm install hono@^4.13.28
```

**2. Add the middleware in `createApp`.**

```ts
import { Hono } from "hono";
import {
  createRateLimitMiddleware,
  createRequestLogger,
  createSecurityHeaders,
  RX_SECURITY_HEADERS,
} from "@veillelabs/hono-kit";

export function createApp(options: ClinicFlowAppOptions): Hono {
  const { logger, middleware: requestLogging } = createRequestLogger({
    name: "clinicflow",
  });

  const app = new Hono();
  app.use(requestLogging);
  app.use("*", createSecurityHeaders({ headers: RX_SECURITY_HEADERS }));
  app.use("/api/rx/*", createRateLimitMiddleware({ maxRequests: 60, windowMs: 60_000 }));
  // ... existing routes
  return app;
}
```

**3. Replace the hand-rolled validation.** Swap every
`body = (await c.req.json()) as Record<string, unknown>` block for a
`zJson(schema)` middleware and read `c.req.valid("json")` in the handler.

**4. Replace the hand-rolled webhook check.** Delete the local
`verifyMetaWebhookSignature` helper and call
`createWebhookVerifier({ secret, profile: "meta" })` on the route.

Then delete the local copies of `createSlidingWindowRateLimiter`,
`resolveClientIp`, `RX_SECURITY_HEADERS`, `applyRxSecurityHeaders` and the
HMAC helpers — they now live in the shared package.

---

## API surface

| Export | Purpose |
| --- | --- |
| `zJson(schema, options?)` | Validate the JSON body; 400 with `{ error, code, details }` |
| `zQuery(schema, options?)` | Validate the query string |
| `zParams(schema, options?)` | Validate path parameters |
| `validationErrorBody(error, options?)` | Build the validation error envelope |
| `createSlidingWindowLimiter(options)` | Sliding-window limiter with injectable clock |
| `createRateLimitMiddleware(options)` | Rate-limit middleware with `Retry-After` |
| `createHonoRateLimiter(options)` | `hono-rate-limiter` adapter with the same envelope |
| `resolveClientIp(c)` | `cf-connecting-ip` → `x-forwarded-for` → `local` |
| `createRequestLogger(options)` | Pino logger + request-logging middleware |
| `createLogger(options)` | Pino logger only |
| `createSecurityHeaders(options)` | Security-header middleware |
| `RX_SECURITY_HEADERS` | The clinicflow prescription-portal header set |
| `DEFAULT_SECURITY_HEADERS` | Broader default header set incl. CSP |
| `applySecurityHeaders(c, headers)` | Apply headers to a context |
| `verifyHmacSignature(rawBody, header, secret, options?)` | Provider-agnostic HMAC check |
| `verifyStandardWebhook(rawBody, headers, secret, options?)` | `standardwebhooks` adapter |
| `createWebhookVerifier(options)` | Webhook verification middleware |
| `WEBHOOK_PROFILES` | `meta`, `razorpay`, `stripe`, `paddle` presets |
| `computeHmacSignature(payload, secret, options?)` | Sign a payload (tests, outbound webhooks) |

---

## Development

```bash
npm install
npm run build      # emits dist/index.js + dist/index.d.ts
npm test           # node --test test/*.test.ts
npm run typecheck  # tsc --noEmit over src and test
```

## License

MIT
