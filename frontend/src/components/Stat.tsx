import type { ReactNode } from "react";

import { useCountUp } from "../motion";
import { Skeleton } from "./Skeleton";

/** The number counts up to its value. "show" turns it into text, for example into a size. */
export function Counter({ value, show = String }: { value: number; show?: (value: number) => string }) {
  return show(useCountUp(value));
}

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
