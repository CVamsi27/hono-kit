import { zValidator } from "@hono/zod-validator";
import { HTTPException } from "hono/http-exception";
import type { Env, MiddlewareHandler, TypedResponse } from "hono";
import type { z } from "zod";

/** Any zod schema accepted by this package. */
export type ZodSchemaLike = z.ZodType;

/** A single field-level validation problem. */
export interface ValidationErrorDetail {
  /** Dot/bracket path of the offending field, e.g. `patient.phone`. */
  path: string;
  /** Human readable explanation. */
  message: string;
  /** Machine readable zod issue code, e.g. `invalid_type`. */
  code: string;
}

/**
 * Consistent error envelope returned by every validator in this package.
 */
export interface ValidationErrorBody {
  error: string;
  code: string;
  details: ValidationErrorDetail[];
}

export interface ValidationOptions {
  /** Human readable message. Defaults per target. */
  error?: string;
  /** Machine readable code. Defaults to `VALIDATION_ERROR`. */
  code?: string;
}

export const DEFAULT_VALIDATION_CODE = "VALIDATION_ERROR";

/**
 * Recognise the errors Hono raises when the request body cannot be parsed.
 */
function isMalformedBodyError(error: unknown): boolean {
  if (error instanceof SyntaxError) {
    return true;
  }
  return error instanceof HTTPException && error.status === 400;
}

/**
 * Normalise a zod error (v3 or v4) into the flat detail list used by the
 * error envelope.
 */
export function toValidationDetails(error: unknown): ValidationErrorDetail[] {
  const issues = (error as { issues?: unknown } | null | undefined)?.issues;
  if (!Array.isArray(issues)) {
    return [];
  }

  return issues.map((issue) => {
    const record = (issue ?? {}) as {
      path?: unknown;
      message?: unknown;
      code?: unknown;
    };
    const path = Array.isArray(record.path)
      ? record.path.map((segment) => String(segment)).join(".")
      : "";
    return {
      path,
      message:
        typeof record.message === "string" ? record.message : "Invalid value",
      code: typeof record.code === "string" ? record.code : "invalid_value",
    };
  });
}

/**
 * Build the `{ error, code, details }` envelope for a failed validation.
 */
export function validationErrorBody(
  error: unknown,
  options: ValidationOptions = {},
): ValidationErrorBody {
  return {
    error: options.error ?? "Invalid request body",
    code: options.code ?? DEFAULT_VALIDATION_CODE,
    details: toValidationDetails(error),
  };
}

export type JsonValidator<T extends ZodSchemaLike> = MiddlewareHandler<
  Env,
  string,
  { in: { json: z.output<T> }; out: { json: z.output<T> } },
  Response & TypedResponse<ValidationErrorBody, 400, "json">
>;

export type QueryValidator<T extends ZodSchemaLike> = MiddlewareHandler<
  Env,
  string,
  { in: { query: z.output<T> }; out: { query: z.output<T> } },
  Response & TypedResponse<ValidationErrorBody, 400, "json">
>;

export type ParamValidator<T extends ZodSchemaLike> = MiddlewareHandler<
  Env,
  string,
  { in: { param: z.output<T> }; out: { param: z.output<T> } },
  Response & TypedResponse<ValidationErrorBody, 400, "json">
>;

/**
 * Validate the JSON request body against a zod schema.
 *
 * Malformed JSON is reported with the same `{ error, code, details }`
 * envelope and HTTP 400 instead of bubbling up as a 500.
 *
 * @example
 * ```ts
 * const bodySchema = z.object({ phone: z.string().min(10) });
 * app.post("/api/patients", zJson(bodySchema), (c) => {
 *   const body = c.req.valid("json"); // typed
 *   return c.json(body);
 * });
 * ```
 */
export function zJson<T extends ZodSchemaLike>(
  schema: T,
  options: ValidationOptions = {},
): JsonValidator<T> {
  // Tracks contexts whose body was successfully parsed. Used to tell a JSON
  // syntax error apart from a `SyntaxError` thrown by a downstream handler.
  const parsedContexts = new WeakSet<object>();

  const validator = zValidator("json", schema, (result, c) => {
    parsedContexts.add(c);
    if (!result.success) {
      return c.json(
        validationErrorBody(result.error, {
          error: options.error ?? "Invalid request body",
          code: options.code ?? DEFAULT_VALIDATION_CODE,
        }),
        400,
      );
    }
    return;
  }) as unknown as MiddlewareHandler<
    Env,
    string,
    { in: { json: z.output<T> }; out: { json: z.output<T> } }
  >;

  return (async (c, next) => {
    try {
      return await validator(c, next);
    } catch (error) {
      // Hono's validator rejects an unparseable body with an HTTPException
      // before the schema ever runs. Rewrite it into the shared envelope so
      // clients always see `{ error, code, details }`.
      if (!parsedContexts.has(c) && isMalformedBodyError(error)) {
        return c.json(
          {
            error: options.error ?? "Invalid JSON body",
            code: options.code ?? "INVALID_JSON",
            details: [
              {
                path: "",
                message:
                  error instanceof Error
                    ? error.message
                    : "Malformed JSON in request body",
                code: "invalid_json",
              },
            ],
          },
          400,
        );
      }
      throw error;
    }
  }) as JsonValidator<T>;
}

/**
 * Validate the query string against a zod schema.
 */
export function zQuery<T extends ZodSchemaLike>(
  schema: T,
  options: ValidationOptions = {},
): QueryValidator<T> {
  const validator = zValidator("query", schema, (result, c) => {
    if (!result.success) {
      return c.json(
        validationErrorBody(result.error, {
          error: options.error ?? "Invalid query parameters",
          code: options.code ?? DEFAULT_VALIDATION_CODE,
        }),
        400,
      );
    }
    return;
  });

  return validator as unknown as QueryValidator<T>;
}

/**
 * Validate the path parameters against a zod schema.
 */
export function zParams<T extends ZodSchemaLike>(
  schema: T,
  options: ValidationOptions = {},
): ParamValidator<T> {
  const validator = zValidator("param", schema, (result, c) => {
    if (!result.success) {
      return c.json(
        validationErrorBody(result.error, {
          error: options.error ?? "Invalid path parameters",
          code: options.code ?? DEFAULT_VALIDATION_CODE,
        }),
        400,
      );
    }
    return;
  });

  return validator as unknown as ParamValidator<T>;
}
