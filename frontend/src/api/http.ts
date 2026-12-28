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

export async function getJson<T>(path: string): Promise<T> {
  return (await (await send("GET", path, {})).json()) as T;
}

export async function postJson<T = void>(path: string, body: object = {}): Promise<T> {
  const headers = { "Content-Type": "application/json" };
  const response = await send("POST", path, { headers, body: JSON.stringify(body) });
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export async function remove(path: string): Promise<void> {
  await send("DELETE", path, {});
}

/** Repeats a request after a short failure. It must be safe to send twice. */
async function withRetries<T>(request: () => Promise<T>): Promise<T> {
  for (const delay of RETRY_DELAYS_MS) {
    try {
      return await request();
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) throw error;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  return request();
}

/** Sends the same bytes on every try. A chunk is never encrypted again. */
export async function putBytes<T>(path: string, body: Bytes): Promise<T> {
  const headers = { "Content-Type": "application/octet-stream" };
  return withRetries(async () => (await (await send("PUT", path, { headers, body })).json()) as T);
}

export async function getBytes(path: string): Promise<Bytes> {
  return withRetries(async () => new Uint8Array(await (await send("GET", path, {})).arrayBuffer()));
}
