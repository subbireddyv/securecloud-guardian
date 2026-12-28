import { NODES, nodeName, nodesUp, nodeState, STATE_NAMES, type HealthState } from "../nodes";
import { CheckIcon, CrossIcon } from "./icons";
import { Machine } from "./Machine";

/** The five nodes with their state from the last health check. */
export function NodeList({ health }: { health: HealthState }) {
  const up = nodesUp(health);
  return (
    <ul className="node-list">
      {NODES.map((node) => {
        const state = nodeState(node, up);
        return (
          <li key={node} className={`node is-${state}`}>
            <Machine state={state} />
            <strong>{nodeName(node)}</strong>
            <span className="node-state">
              {state === "up" && <CheckIcon />}
              {state === "down" && <CrossIcon />}
              {health === "loading" ? "Checking" : STATE_NAMES[state]}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
