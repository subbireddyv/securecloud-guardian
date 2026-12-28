import type { ReactNode } from "react";

import { Skeleton } from "./Skeleton";

/** One number with a name. Without a value it is still loading. */
export function Stat({ name, value, children }: { name: string; value: ReactNode; children?: ReactNode }) {
  return (
    <li className="panel stat">
      <span className="stat-name">{name}</span>
      <strong>{value ?? <Skeleton className="is-number" />}</strong>
      {children}
    </li>
  );
}
