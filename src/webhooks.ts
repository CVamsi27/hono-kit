import { createHmac, timingSafeEqual } from "node:crypto";
import { Webhook, WebhookVerificationError } from "standardwebhooks";
import type { MiddlewareHandler } from "hono";

export type HmacAlgorithm = "sha256" | "sha512";
export type HmacEncoding = "hex" | "base64";

/**
 * How the signature header is shaped.
 *
 * - `prefixed` — `sha256=<hex>` (Meta WhatsApp)
 * - `raw` — bare `<hex>` (Razorpay)
 * - `keyValue` — `t=<ts>,v1=<hex>` (Stripe) or `ts=<ts>;h1=<hex>` (Paddle)
 */
export type HmacEnvelope = "prefixed" | "raw" | "keyValue";

export interface HmacVerifyOptions {
  /** Header layout. Defaults to `prefixed`. */
  envelope?: HmacEnvelope;
  /** HMAC algorithm. Defaults to `sha256`. */
  algorithm?: HmacAlgorithm;
  /** Signature encoding. Defaults to `hex`. */
  encoding?: HmacEncoding;
  /** Prefix stripped from the header in the `prefixed` envelope. Defaults to `sha256=`. */
  prefix?: string;
  /** Timestamp key in the `keyValue` envelope. Defaults to `t`. */
  timestampKey?: string;
  /** Signature key in the `keyValue` envelope. Defaults to `v1`. */
  signatureKey?: string;
  /** Separator between key/value pairs in the `keyValue` envelope. Defaults to `,`. */
  timestampSeparator?: string;
  /** Builds the signed payload. Defaults to the raw body. */
  payloadFormat?: (rawBody: string, timestamp: number) => string;
  /** Rejects timestamps further than this many seconds from now. */
  toleranceSeconds?: number;
  /** Injectable clock returning epoch seconds. */
  now?: () => number;
}

export interface WebhookVerificationResult {
  valid: boolean;
  /** Why the signature was rejected. */
  reason?: string;
  /** Timestamp parsed from the signature header, when present. */
  timestamp?: number;
}

export interface WebhookProfile extends HmacVerifyOptions {
  /** Header carrying the signature for this provider. */
  signatureHeader: string;
}

/**
 * Ready-made profiles for the providers used across the portfolio.
 */
export const WEBHOOK_PROFILES = {
  /** Meta WhatsApp Cloud API — `X-Hub-Signature-256: sha256=<hex>`. */
  meta: {
    envelope: "prefixed",
    prefix: "sha256=",
    signatureHeader: "x-hub-signature-256",
  },
  /** Razorpay — `X-Razorpay-Signature: <hex>`. */
  razorpay: {
    envelope: "raw",
    signatureHeader: "x-razorpay-signature",
  },
  /** Stripe — `Stripe-Signature: t=<ts>,v1=<hex>` over `<ts>.<rawBody>`. */
  stripe: {
    envelope: "keyValue",
    timestampKey: "t",
    signatureKey: "v1",
    timestampSeparator: ",",
    payloadFormat: (rawBody: string, timestamp: number) =>
      `${timestamp}.${rawBody}`,
    toleranceSeconds: 300,
    signatureHeader: "stripe-signature",
  },
  /** Paddle — `Paddle-Signature: ts=<ts>;h1=<hex>` over `<ts>:<rawBody>`. */
  paddle: {
    envelope: "keyValue",
    timestampKey: "ts",
    signatureKey: "h1",
    timestampSeparator: ";",
    payloadFormat: (rawBody: string, timestamp: number) =>
      `${timestamp}:${rawBody}`,
    toleranceSeconds: 300,
    signatureHeader: "paddle-signature",
  },
} as const satisfies Record<string, WebhookProfile>;

/**
 * Compute an HMAC signature. Useful for signing test fixtures and for
 * provider-specific outbound webhooks.
 */
export function computeHmacSignature(
  payload: string,
  secret: string,
  options: { algorithm?: HmacAlgorithm; encoding?: HmacEncoding } = {},
): string {
  const digest = createHmac(options.algorithm ?? "sha256", secret)
    .update(payload, "utf8")
    .digest();
  return options.encoding === "base64"
    ? digest.toString("base64")
    : digest.toString("hex");
}

function decodeSignature(value: string, encoding: HmacEncoding): Buffer | null {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  if (encoding === "hex") {
    if (!/^[0-9a-fA-F]+$/.test(trimmed) || trimmed.length % 2 !== 0) {
      return null;
    }
    return Buffer.from(trimmed, "hex");
  }
  if (!/^[A-Za-z0-9+/_-]+={0,2}$/.test(trimmed)) {
    return null;
  }
  return Buffer.from(trimmed, "base64");
}

function parseKeyValueHeader(
  header: string,
  separator: string,
  timestampKey: string,
  signatureKey: string,
): { timestamp: number | null; signatures: string[] } {
  let timestamp: number | null = null;
  const signatures: string[] = [];

  for (const part of header.split(separator)) {
    const clean = part.trim();
    const separatorIndex = clean.indexOf("=");
    if (separatorIndex <= 0) {
      continue;
    }
    const key = clean.slice(0, separatorIndex).trim();
    const value = clean.slice(separatorIndex + 1).trim();
    if (key === timestampKey && /^\d+$/.test(value)) {
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed)) {
        timestamp = parsed;
      }
    } else if (key === signatureKey && value.length > 0) {
      signatures.push(value);
    }
  }

  return { timestamp, signatures };
}

/**
 * Verify a provider-agnostic HMAC webhook signature.
 *
 * `rawBody` must be the exact bytes the provider signed. Never pass a
 * re-serialised object: `JSON.stringify(JSON.parse(raw))` is not guaranteed
 * to reproduce the original bytes.
 */
export function verifyHmacSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  secret: string,
  options: HmacVerifyOptions = {},
): WebhookVerificationResult {
  if (!secret) {
    return { valid: false, reason: "Webhook secret is not configured" };
  }
  if (!signatureHeader || !signatureHeader.trim()) {
    return { valid: false, reason: "Missing signature header" };
  }

  const envelope = options.envelope ?? "prefixed";
  const algorithm = options.algorithm ?? "sha256";
  const encoding = options.encoding ?? "hex";
  const now = options.now ?? (() => Math.floor(Date.now() / 1000));

  let candidates: string[] = [];
  let timestamp: number | undefined;

  if (envelope === "keyValue") {
    const timestampKey = options.timestampKey ?? "t";
    const signatureKey = options.signatureKey ?? "v1";
    const parsed = parseKeyValueHeader(
      signatureHeader,
      options.timestampSeparator ?? ",",
      timestampKey,
      signatureKey,
    );

    if (parsed.timestamp === null) {
      return {
        valid: false,
        reason: `Missing ${timestampKey} timestamp in signature header`,
      };
    }
    if (parsed.signatures.length === 0) {
      return {
        valid: false,
        reason: `Missing ${signatureKey} signature in signature header`,
      };
    }

    timestamp = parsed.timestamp;
    candidates = parsed.signatures;

    if (options.toleranceSeconds !== undefined) {
      const tolerance = Math.max(0, options.toleranceSeconds);
      if (Math.abs(now() - timestamp) > tolerance) {
        return {
          valid: false,
          reason: "Signature timestamp outside tolerance window",
          timestamp,
        };
      }
    }
  } else if (envelope === "prefixed") {
    const prefix = options.prefix ?? "sha256=";
    if (!signatureHeader.startsWith(prefix)) {
      return {
        valid: false,
        reason: `Signature header does not start with "${prefix}"`,
      };
    }
    candidates = [signatureHeader.slice(prefix.length)];
  } else {
    candidates = [signatureHeader];
  }

  const payload =
    timestamp !== undefined && options.payloadFormat
      ? options.payloadFormat(rawBody, timestamp)
      : rawBody;

  const expected = createHmac(algorithm, secret).update(payload, "utf8").digest();

  for (const candidate of candidates) {
    const candidateBuffer = decodeSignature(candidate, encoding);
    if (!candidateBuffer) {
      continue;
    }
    if (
      candidateBuffer.length === expected.length &&
      timingSafeEqual(candidateBuffer, expected)
    ) {
      return timestamp !== undefined
        ? { valid: true, timestamp }
        : { valid: true };
    }
  }

  return timestamp !== undefined
    ? { valid: false, reason: "Signature mismatch", timestamp }
    : { valid: false, reason: "Signature mismatch" };
}

export interface StandardWebhookHeaders {
  id?: string;
  timestamp?: string;
  signature?: string;
}

export interface StandardWebhookResult extends WebhookVerificationResult {
  /** Parsed payload returned by `standardwebhooks`, when verification passed. */
  payload?: unknown;
}

/**
 * Verify a webhook using the standard id/timestamp/signature envelope
 * (`webhook-id`, `webhook-timestamp`, `webhook-signature`) via the
 * `standardwebhooks` package.
 *
 * `rawBody` must be the exact bytes the provider signed. By default the
 * secret is treated as base64 (the `whsec_` convention); pass
 * `format: "raw"` to use the secret bytes verbatim.
 */
export function verifyStandardWebhook(
  rawBody: string,
  headers: Record<string, string>,
  secret: string,
  options: { headers?: StandardWebhookHeaders; format?: "raw" } = {},
): StandardWebhookResult {
  if (!secret) {
    return { valid: false, reason: "Webhook secret is not configured" };
  }

  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    normalized[key.toLowerCase()] = value;
  }

  const id = normalized[(options.headers?.id ?? "webhook-id").toLowerCase()];
  const timestamp = normalized[
    (options.headers?.timestamp ?? "webhook-timestamp").toLowerCase()
  ];
  const signature = normalized[
    (options.headers?.signature ?? "webhook-signature").toLowerCase()
  ];

  if (!id || !timestamp || !signature) {
    return { valid: false, reason: "Missing standard webhook headers" };
  }

  try {
    const webhook =
      options.format === "raw"
        ? new Webhook(secret, { format: "raw" })
        : new Webhook(secret);
    const payload = webhook.verify(rawBody, {
      "webhook-id": id,
      "webhook-timestamp": timestamp,
      "webhook-signature": signature,
    });
    const parsedTimestamp = Number(timestamp);
    return {
      valid: true,
      payload,
      ...(Number.isSafeInteger(parsedTimestamp)
        ? { timestamp: parsedTimestamp }
        : {}),
    };
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return { valid: false, reason: error.message };
    }
    return {
      valid: false,
      reason:
        error instanceof Error ? error.message : "Webhook verification failed",
    };
  }
}

export interface WebhookVerifierEnv {
  Variables: {
    webhookRawBody: string;
    webhookPayload: unknown;
  };
}

export interface WebhookVerifierOptions {
  /** Shared secret used to sign the payload. */
  secret: string;
  /** Provider profile name, or explicit HMAC options. */
  profile?: keyof typeof WEBHOOK_PROFILES | HmacVerifyOptions;
  /** Verify using the standardwebhooks envelope instead of an HMAC profile. */
  standard?: boolean;
  /** Overrides the profile's signature header. */
  signatureHeader?: string;
  /** Header names for the standard envelope. */
  standardHeaders?: StandardWebhookHeaders;
  /** Secret format for the standard envelope. Defaults to base64 (`whsec_` convention). */
  standardFormat?: "raw";
  /** Tolerance in seconds for timestamped HMAC profiles. */
  toleranceSeconds?: number;
  /** Injectable clock returning epoch seconds. */
  now?: () => number;
  /** HTTP status used when verification fails. Defaults to 401. */
  invalidStatus?: 401 | 403;
  /** Message used when verification fails. */
  invalidMessage?: string;
}

/**
 * Middleware that verifies a webhook signature and exposes the raw body plus
 * the parsed payload on the context.
 *
 * The raw body is read once with `c.req.text()`, so the signature is always
 * checked against the bytes the provider actually sent.
 */
export function createWebhookVerifier(
  options: WebhookVerifierOptions,
): MiddlewareHandler<WebhookVerifierEnv> {
  const profileName =
    typeof options.profile === "string" ? options.profile : undefined;
  const profileOptions: HmacVerifyOptions = profileName
    ? { ...WEBHOOK_PROFILES[profileName] }
    : typeof options.profile === "object"
      ? { ...options.profile }
      : {};
  const profileSignatureHeader = profileName
    ? WEBHOOK_PROFILES[profileName].signatureHeader
    : undefined;

  const verifyOptions: HmacVerifyOptions = {
    ...profileOptions,
    ...(options.toleranceSeconds !== undefined
      ? { toleranceSeconds: options.toleranceSeconds }
      : {}),
    ...(options.now ? { now: options.now } : {}),
  };

  const signatureHeader =
    options.signatureHeader ??
    profileSignatureHeader ??
    WEBHOOK_PROFILES.meta.signatureHeader;

  return async (c, next) => {
    const rawBody = await c.req.text();
    let result: WebhookVerificationResult;
    let payload: unknown;

    if (options.standard) {
      const standardResult = verifyStandardWebhook(
        rawBody,
        {
          "webhook-id":
            c.req.header(options.standardHeaders?.id ?? "webhook-id") ?? "",
          "webhook-timestamp":
            c.req.header(options.standardHeaders?.timestamp ?? "webhook-timestamp") ??
            "",
          "webhook-signature":
            c.req.header(options.standardHeaders?.signature ?? "webhook-signature") ??
            "",
        },
        options.secret,
        options.standardHeaders || options.standardFormat
          ? {
              ...(options.standardHeaders
                ? { headers: options.standardHeaders }
                : {}),
              ...(options.standardFormat ? { format: options.standardFormat } : {}),
            }
          : {},
      );
      result = standardResult;
      payload = standardResult.payload;
    } else {
      result = verifyHmacSignature(
        rawBody,
        c.req.header(signatureHeader),
        options.secret,
        verifyOptions,
      );
    }

    if (!result.valid) {
      return c.json(
        {
          error: options.invalidMessage ?? "Invalid webhook signature",
          code: "INVALID_WEBHOOK_SIGNATURE",
          details: [
            {
              path: "",
              message: result.reason ?? "Invalid signature",
              code: "invalid_signature",
            },
          ],
        },
        options.invalidStatus ?? 401,
      );
    }

    c.set("webhookRawBody", rawBody);

    if (payload === undefined) {
      try {
        payload = JSON.parse(rawBody);
      } catch {
        payload = rawBody;
      }
    }
    c.set("webhookPayload", payload);

    await next();
  };
}
