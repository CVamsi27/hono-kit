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
export declare const DEFAULT_VALIDATION_CODE = "VALIDATION_ERROR";
/**
 * Normalise a zod error (v3 or v4) into the flat detail list used by the
 * error envelope.
 */
export declare function toValidationDetails(error: unknown): ValidationErrorDetail[];
/**
 * Build the `{ error, code, details }` envelope for a failed validation.
 */
export declare function validationErrorBody(error: unknown, options?: ValidationOptions): ValidationErrorBody;
export type JsonValidator<T extends ZodSchemaLike> = MiddlewareHandler<Env, string, {
    in: {
        json: z.output<T>;
    };
    out: {
        json: z.output<T>;
    };
}, Response & TypedResponse<ValidationErrorBody, 400, "json">>;
export type QueryValidator<T extends ZodSchemaLike> = MiddlewareHandler<Env, string, {
    in: {
        query: z.output<T>;
    };
    out: {
        query: z.output<T>;
    };
}, Response & TypedResponse<ValidationErrorBody, 400, "json">>;
export type ParamValidator<T extends ZodSchemaLike> = MiddlewareHandler<Env, string, {
    in: {
        param: z.output<T>;
    };
    out: {
        param: z.output<T>;
    };
}, Response & TypedResponse<ValidationErrorBody, 400, "json">>;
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
export declare function zJson<T extends ZodSchemaLike>(schema: T, options?: ValidationOptions): JsonValidator<T>;
/**
 * Validate the query string against a zod schema.
 */
export declare function zQuery<T extends ZodSchemaLike>(schema: T, options?: ValidationOptions): QueryValidator<T>;
/**
 * Validate the path parameters against a zod schema.
 */
export declare function zParams<T extends ZodSchemaLike>(schema: T, options?: ValidationOptions): ParamValidator<T>;
//# sourceMappingURL=validation.d.ts.map