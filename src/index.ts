/**
 * @veillelabs/hono-kit
 *
 * Reusable Hono middleware for the Veille Labs app portfolio: request
 * validation, rate limiting, structured logging, security headers and webhook
 * signature verification.
 */

export {
  DEFAULT_VALIDATION_CODE,
  toValidationDetails,
  validationErrorBody,
  zJson,
  zParams,
  zQuery,
  type JsonValidator,
  type ParamValidator,
  type QueryValidator,
  type ValidationErrorBody,
  type ValidationErrorDetail,
  type ValidationOptions,
  type ZodSchemaLike,
} from "./validation.ts";

export {
  DEFAULT_RATE_LIMIT_CODE,
  DEFAULT_RATE_LIMIT_MESSAGE,
  createHonoRateLimiter,
  createRateLimitMiddleware,
  createSlidingWindowLimiter,
  resolveClientIp,
  type HonoRateLimiterAdapterOptions,
  type RateLimitDecision,
  type RateLimitErrorBody,
  type RateLimitMiddlewareOptions,
  type RateLimiterOptions,
  type SlidingWindowLimiter,
} from "./rate-limit.ts";

export {
  DEFAULT_REQUEST_ID_HEADER,
  createLogger,
  createRequestLogger,
  resolveRequestId,
  type LoggerOptions,
  type RequestLogger,
  type RequestLoggerEnv,
  type RequestLoggerOptions,
} from "./logging.ts";

export {
  DEFAULT_CONTENT_SECURITY_POLICY,
  DEFAULT_SECURITY_HEADERS,
  RX_SECURITY_HEADERS,
  applySecurityHeaders,
  createSecurityHeaders,
  resolveSecurityHeaders,
  type SecurityHeadersOptions,
} from "./security-headers.ts";

export {
  WEBHOOK_PROFILES,
  computeHmacSignature,
  createWebhookVerifier,
  verifyHmacSignature,
  verifyStandardWebhook,
  type HmacAlgorithm,
  type HmacEncoding,
  type HmacEnvelope,
  type HmacVerifyOptions,
  type StandardWebhookHeaders,
  type StandardWebhookResult,
  type WebhookProfile,
  type WebhookVerificationResult,
  type WebhookVerifierEnv,
  type WebhookVerifierOptions,
} from "./webhooks.ts";
