import { useEffect, useState } from "react";

import { checkLoginLibrary } from "../crypto/loginLibrary";
import { fetchHealth, type Health } from "../health";

const REFRESH_MS = 10_000;

const SUMMARY: Record<Health["status"], string> = {
  ok: "All services are up.",
  degraded: "Some storage nodes are down. The remaining nodes are enough to read files.",
  down: "The app cannot work right now.",
};

const NAMES: Record<string, string> = { database: "Database", auth: "Login service" };

function serviceName(id: string): string {
  return NAMES[id] ?? id.replace(/^node(\d+)$/, "Storage node $1");
}

function useHealth(): Health | "loading" | "unreachable" {
  const [health, setHealth] = useState<Health | "loading" | "unreachable">("loading");

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      fetchHealth(controller.signal).then(setHealth, () => {
        if (!controller.signal.aborted) setHealth("unreachable");
      });
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, []);

  return health;
}

function useLoginLibrary(): "loading" | "ready" | "failed" {
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");

  useEffect(() => {
    checkLoginLibrary().then(
      () => {
        setState("ready");
      },
      () => {
        setState("failed");
      },
    );
  }, []);

  return state;
}

function summary(health: ReturnType<typeof useHealth>): string {
  if (health === "loading") return "Checking services...";
  if (health === "unreachable") return "The backend cannot be reached.";
  return SUMMARY[health.status];
}

export function StatusPage() {
  const health = useHealth();
  const loginLibrary = useLoginLibrary();

  return (
    <main>
      <h1>SecureCloud Guardian</h1>
      <p role="status">{summary(health)}</p>
      {typeof health === "object" && (
        <table>
          <thead>
            <tr>
              <th scope="col">Service</th>
              <th scope="col">State</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(health.services).map(([id, state]) => (
              <tr key={id}>
                <td>{serviceName(id)}</td>
                <td className={state}>{state}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>Login library: {loginLibrary}</p>
    </main>
  );
}
