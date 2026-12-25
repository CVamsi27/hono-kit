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
export declare const WEBHOOK_PROFILES: {
    /** Meta WhatsApp Cloud API — `X-Hub-Signature-256: sha256=<hex>`. */
    readonly meta: {
        readonly envelope: "prefixed";
        readonly prefix: "sha256=";
        readonly signatureHeader: "x-hub-signature-256";
    };
    /** Razorpay — `X-Razorpay-Signature: <hex>`. */
    readonly razorpay: {
        readonly envelope: "raw";
        readonly signatureHeader: "x-razorpay-signature";
    };
    /** Stripe — `Stripe-Signature: t=<ts>,v1=<hex>` over `<ts>.<rawBody>`. */
    readonly stripe: {
        readonly envelope: "keyValue";
        readonly timestampKey: "t";
        readonly signatureKey: "v1";
        readonly timestampSeparator: ",";
        readonly payloadFormat: (rawBody: string, timestamp: number) => string;
        readonly toleranceSeconds: 300;
        readonly signatureHeader: "stripe-signature";
    };
    /** Paddle — `Paddle-Signature: ts=<ts>;h1=<hex>` over `<ts>:<rawBody>`. */
    readonly paddle: {
        readonly envelope: "keyValue";
        readonly timestampKey: "ts";
        readonly signatureKey: "h1";
        readonly timestampSeparator: ";";
        readonly payloadFormat: (rawBody: string, timestamp: number) => string;
        readonly toleranceSeconds: 300;
        readonly signatureHeader: "paddle-signature";
    };
};
/**
 * Compute an HMAC signature. Useful for signing test fixtures and for
 * provider-specific outbound webhooks.
 */
export declare function computeHmacSignature(payload: string, secret: string, options?: {
    algorithm?: HmacAlgorithm;
    encoding?: HmacEncoding;
}): string;
/**
 * Verify a provider-agnostic HMAC webhook signature.
 *
 * `rawBody` must be the exact bytes the provider signed. Never pass a
 * re-serialised object: `JSON.stringify(JSON.parse(raw))` is not guaranteed
 * to reproduce the original bytes.
 */
export declare function verifyHmacSignature(rawBody: string, signatureHeader: string | null | undefined, secret: string, options?: HmacVerifyOptions): WebhookVerificationResult;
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
export declare function verifyStandardWebhook(rawBody: string, headers: Record<string, string>, secret: string, options?: {
    headers?: StandardWebhookHeaders;
    format?: "raw";
}): StandardWebhookResult;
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
export declare function createWebhookVerifier(options: WebhookVerifierOptions): MiddlewareHandler<WebhookVerifierEnv>;
//# sourceMappingURL=webhooks.d.ts.map