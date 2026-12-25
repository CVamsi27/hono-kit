import { zValidator } from "@hono/zod-validator";
import { HTTPException } from "hono/http-exception";
export const DEFAULT_VALIDATION_CODE = "VALIDATION_ERROR";
/**
 * Recognise the errors Hono raises when the request body cannot be parsed.
 */
function isMalformedBodyError(error) {
    if (error instanceof SyntaxError) {
        return true;
    }
    return error instanceof HTTPException && error.status === 400;
}
/**
 * Normalise a zod error (v3 or v4) into the flat detail list used by the
 * error envelope.
 */
export function toValidationDetails(error) {
    const issues = error?.issues;
    if (!Array.isArray(issues)) {
        return [];
    }
    return issues.map((issue) => {
        const record = (issue ?? {});
        const path = Array.isArray(record.path)
            ? record.path.map((segment) => String(segment)).join(".")
            : "";
        return {
            path,
            message: typeof record.message === "string" ? record.message : "Invalid value",
            code: typeof record.code === "string" ? record.code : "invalid_value",
        };
    });
}
/**
 * Build the `{ error, code, details }` envelope for a failed validation.
 */
export function validationErrorBody(error, options = {}) {
    return {
        error: options.error ?? "Invalid request body",
        code: options.code ?? DEFAULT_VALIDATION_CODE,
        details: toValidationDetails(error),
    };
}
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
export function zJson(schema, options = {}) {
    // Tracks contexts whose body was successfully parsed. Used to tell a JSON
    // syntax error apart from a `SyntaxError` thrown by a downstream handler.
    const parsedContexts = new WeakSet();
    const validator = zValidator("json", schema, (result, c) => {
        parsedContexts.add(c);
        if (!result.success) {
            return c.json(validationErrorBody(result.error, {
                error: options.error ?? "Invalid request body",
                code: options.code ?? DEFAULT_VALIDATION_CODE,
            }), 400);
        }
        return;
    });
    return (async (c, next) => {
        try {
            return await validator(c, next);
        }
        catch (error) {
            // Hono's validator rejects an unparseable body with an HTTPException
            // before the schema ever runs. Rewrite it into the shared envelope so
            // clients always see `{ error, code, details }`.
            if (!parsedContexts.has(c) && isMalformedBodyError(error)) {
                return c.json({
                    error: options.error ?? "Invalid JSON body",
                    code: options.code ?? "INVALID_JSON",
                    details: [
                        {
                            path: "",
                            message: error instanceof Error
                                ? error.message
                                : "Malformed JSON in request body",
                            code: "invalid_json",
                        },
                    ],
                }, 400);
            }
            throw error;
        }
    });
}
/**
 * Validate the query string against a zod schema.
 */
export function zQuery(schema, options = {}) {
    const validator = zValidator("query", schema, (result, c) => {
        if (!result.success) {
            return c.json(validationErrorBody(result.error, {
                error: options.error ?? "Invalid query parameters",
                code: options.code ?? DEFAULT_VALIDATION_CODE,
            }), 400);
        }
        return;
    });
    return validator;
}
/**
 * Validate the path parameters against a zod schema.
 */
export function zParams(schema, options = {}) {
    const validator = zValidator("param", schema, (result, c) => {
        if (!result.success) {
            return c.json(validationErrorBody(result.error, {
                error: options.error ?? "Invalid path parameters",
                code: options.code ?? DEFAULT_VALIDATION_CODE,
            }), 400);
        }
        return;
    });
    return validator;
}
//# sourceMappingURL=validation.js.map