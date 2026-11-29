export class AppError extends Error {
  readonly code: string;
  readonly status: number;
  readonly hint?: string;
  readonly details?: unknown;

  constructor(
    code: string,
    message: string,
    options: { status?: number; hint?: string; details?: unknown; cause?: unknown } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.status = options.status ?? 400;
    this.hint = options.hint;
    this.details = options.details;
    if (options.cause) this.cause = options.cause;
  }
}

export const errors = {
  notFound: (what: string) =>
    new AppError("NOT_FOUND", `${what} was not found in the OpenCode database.`, {
      status: 404,
      hint: "Reload the session list. The row may have been deleted or moved since this page loaded.",
    }),
  badRequest: (message: string, hint?: string) =>
    new AppError("BAD_REQUEST", message, { status: 400, hint }),
  conflict: (message: string, hint?: string, details?: unknown) =>
    new AppError("CONFLICT", message, { status: 409, hint, details }),
  blocked: (message: string, hint?: string, details?: unknown) =>
    new AppError("BLOCKED", message, { status: 422, hint, details }),
  unsupported: (message: string, hint?: string) =>
    new AppError("UNSUPPORTED", message, { status: 501, hint }),
  internal: (message: string, details?: unknown) =>
    new AppError("INTERNAL", message, { status: 500, details }),
};

export function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}
