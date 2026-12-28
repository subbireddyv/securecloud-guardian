import { useEffect, useState } from "react";

import type { HealthState } from "./nodes";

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

const REFRESH_MS = 10_000;

/** Checks again every 10 seconds. The time is that of the last answer. */
export function useHealth(): { health: HealthState; checkedAt: Date | undefined } {
  const [health, setHealth] = useState<HealthState>("loading");
  const [checkedAt, setCheckedAt] = useState<Date>();

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      fetchHealth(controller.signal).then(
        (report) => {
          setHealth(report);
          setCheckedAt(new Date());
        },
        () => {
          if (!controller.signal.aborted) setHealth("unreachable");
        },
      );
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, []);

  return { health, checkedAt };
}
