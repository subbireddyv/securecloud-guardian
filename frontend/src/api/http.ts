import type { Bytes } from "../crypto/bytes";

/** A refusal from the server. The codes are listed next to each route in the backend. */
export class ApiError extends Error {
  override name = "ApiError";
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(`The server refused the request: ${code}`);
    this.status = status;
    this.code = code;
  }
}

const RETRY_DELAYS_MS = [500, 1500];

interface Options {
  signal?: AbortSignal | undefined;
  /** Lets the request finish when the page is closed. */
  keepalive?: boolean;
}

async function send(method: string, path: string, init: RequestInit): Promise<Response> {
  const response = await fetch(`/api${path}`, {
    ...init,
    method,
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
  });
  if (response.ok) return response;
  // nginx answers with HTML, for example when the backend is down.
  const body: unknown = await response.json().catch(() => undefined);
  const code = (body as { detail?: unknown } | undefined)?.detail;
  throw new ApiError(response.status, typeof code === "string" ? code : "server_error");
}

export async function getJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  return (await (await send("GET", path, { signal: signal ?? null })).json()) as T;
}

async function sendJson<T>(
  method: string,
  path: string,
  body: object,
  signal?: AbortSignal,
): Promise<T> {
  const headers = { "Content-Type": "application/json" };
  const init = { headers, body: JSON.stringify(body), signal: signal ?? null };
  const response = await send(method, path, init);
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function postJson<T = void>(path: string, body: object = {}, signal?: AbortSignal): Promise<T> {
  return sendJson("POST", path, body, signal);
}

export function putJson(path: string, body: object, signal?: AbortSignal): Promise<void> {
  return sendJson("PUT", path, body, signal);
}

export async function remove(path: string, { signal, keepalive }: Options = {}): Promise<void> {
  await send("DELETE", path, { signal: signal ?? null, keepalive: keepalive ?? false });
}

/** Repeats a request after a short failure. It must be safe to send twice. */
async function withRetries<T>(signal: AbortSignal, request: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await request();
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof ApiError && error.status < 500) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return request();
}

/** Sends the same bytes on every try. A chunk is never encrypted again. */
export async function putBytes<T>(path: string, body: Bytes, signal: AbortSignal): Promise<T> {
  const headers = { "Content-Type": "application/octet-stream" };
  return withRetries(signal, async () => {
    return (await (await send("PUT", path, { headers, body, signal })).json()) as T;
  });
}

export async function getBytes(path: string, signal: AbortSignal): Promise<Bytes> {
  return withRetries(signal, async () => {
    return new Uint8Array(await (await send("GET", path, { signal })).arrayBuffer());
  });
}
