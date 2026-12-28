import { useEffect, useState } from "react";

import { fetchHealth } from "../../src/health";
import type { HealthState } from "../../src/nodes";
import { server } from "../demo";

export type { Health, ServiceState } from "../../src/health";

const REFRESH_MS = 10_000;

/** Like the real one, but it also asks at once when a visitor switches a node. */
export function useHealth(): { health: HealthState; checkedAt: Date | undefined } {
  const [health, setHealth] = useState<HealthState>("loading");
  const [checkedAt, setCheckedAt] = useState<Date>();

  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => {
      void fetchHealth(controller.signal).then((report) => {
        setHealth(report);
        setCheckedAt(new Date());
      });
    };
    refresh();
    const timer = setInterval(refresh, REFRESH_MS);
    const stopListening = server.onSwitch(refresh);
    return () => {
      clearInterval(timer);
      controller.abort();
      stopListening();
    };
  }, []);

  return { health, checkedAt };
}
