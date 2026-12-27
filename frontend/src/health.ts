export type ServiceState = "up" | "down";

export interface Health {
  status: "ok" | "degraded" | "down";
  services: Record<string, ServiceState>;
}

const STATUSES: unknown[] = ["ok", "degraded", "down"];

export async function fetchHealth(signal: AbortSignal): Promise<Health> {
  const response = await fetch("/api/health/ready", { signal, cache: "no-store" });
  // 503 is a normal reply here: the backend answers, but the app is down.
  if (!response.ok && response.status !== 503) {
    throw new Error(`Unexpected reply: ${String(response.status)}`);
  }
  const body = (await response.json()) as Partial<Health>;
  if (!STATUSES.includes(body.status) || !body.services) {
    throw new Error("The reply is not a health report");
  }
  return body as Health;
}
