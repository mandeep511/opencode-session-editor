let token: string | null = null;
let tokenRequest: Promise<string> | null = null;

export class ClientError extends Error {
  readonly code: string;
  readonly hint?: string;
  readonly details?: unknown;
  readonly status: number;

  constructor(status: number, body: { code?: string; message?: string; hint?: string; details?: unknown } | null) {
    super(body?.message ?? `Request failed with status ${status}`);
    this.name = "ClientError";
    this.status = status;
    this.code = body?.code ?? "REQUEST_FAILED";
    this.hint = body?.hint;
    this.details = body?.details;
  }
}

async function fetchToken(): Promise<string> {
  if (tokenRequest) return tokenRequest;
  tokenRequest = (async () => {
    const response = await fetch("/api/token");
    if (!response.ok) {
      throw new ClientError(response.status, { message: "Could not authenticate with the local Recast server." });
    }
    const body = (await response.json()) as { token: string };
    token = body.token;
    return token;
  })().finally(() => {
    tokenRequest = null;
  });
  return tokenRequest;
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!token) await fetchToken();
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "content-type": "application/json" } : {}),
      "x-recast-token": token!,
      ...(init.headers ?? {}),
    },
    cache: "no-store",
  });
  if (response.status === 401) {
    token = null;
    await fetchToken();
    return api<T>(path, init);
  }
  const text = await response.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = { error: { code: "BAD_RESPONSE", message: text.slice(0, 500) } };
    }
  }
  if (!response.ok) {
    const body = (parsed as { error?: { code?: string; message?: string; hint?: string; details?: unknown } } | null)?.error ?? null;
    throw new ClientError(response.status, body);
  }
  return parsed as T;
}

export function jsonBody(value: unknown): RequestInit {
  return {
    method: "POST",
    body: JSON.stringify(value),
  };
}

export function errorMessage(error: unknown): string {
  if (error instanceof ClientError) return error.message;
  if (error instanceof Error) return error.message;
  return String(error);
}

export function errorHint(error: unknown): string | undefined {
  return error instanceof ClientError ? error.hint : undefined;
}
