import type { NodeState } from "../nodes";

/** A storage node. The lights are solid when it is up, and rings when it is not. */
export function Machine({ state }: { state: NodeState }) {
  return (
    <svg className={`machine is-${state}`} viewBox="0 0 30 28" aria-hidden="true">
      <path className="machine-case" d="M1 2h28v10H1zM1 16h28v10H1z" />
      <circle cx="8" cy="7" r="2.5" />
      <circle cx="8" cy="21" r="2.5" />
    </svg>
  );
}
