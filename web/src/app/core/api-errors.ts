import { HttpErrorResponse } from "@angular/common/http";
import { GENERIC_API_ERROR_MESSAGE } from "./constants";
import type { ApiErrorBody, ApiFailure, OpaCompileError } from "./models";

export function readApiFailure(error: unknown): ApiFailure {
    const isHttpError = error instanceof HttpErrorResponse;

    if (!isHttpError) {
        return { message: GENERIC_API_ERROR_MESSAGE, compileErrors: [] };
    }

    const body = error.error as ApiErrorBody | string | null | undefined;
    const isObjectBody = typeof body === "object" && body !== null;

    if (isObjectBody) {
        const message = typeof body.message === "string" && body.message.length > 0
            ? body.message
            : GENERIC_API_ERROR_MESSAGE;
        const compileErrors: OpaCompileError[] = Array.isArray(body.errors) ? body.errors : [];

        return { message, compileErrors };
    }

    if (typeof body === "string" && body.length > 0) {
        return { message: body, compileErrors: [] };
    }

    return { message: GENERIC_API_ERROR_MESSAGE, compileErrors: [] };
}
