import { ZodError } from "zod";

/** An expected failure that is safe to describe to the caller. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
  }
}

/** Turns thrown errors into one consistent JSON shape: { error: { code, message, fields? } }. */
export async function respond(work: () => Promise<Response>): Promise<Response> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ZodError) {
      const fields: Record<string, string> = {};
      for (const issue of error.issues) fields[issue.path.join(".") || "body"] ??= issue.message;
      return errorResponse(new ApiError(400, "validation_failed", "Check the highlighted fields.", fields));
    }
    if (error instanceof ApiError) return errorResponse(error);
    console.error("Unhandled API error:", error);
    return errorResponse(new ApiError(500, "internal_error", "Something went wrong on the server. Try again."));
  }
}

function errorResponse({ status, code, message, fields }: ApiError): Response {
  return Response.json({ error: { code, message, fields } }, { status });
}

export async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new ApiError(400, "invalid_json", "The request body must be valid JSON.");
  }
}
