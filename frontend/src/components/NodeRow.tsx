import { NODES, nodeName, nodesUp, type HealthState } from "../nodes";
import { CheckIcon, CrossIcon } from "./icons";
import { NodePiece } from "./SplitFile";

/** The five nodes with their state from the last health check. */
export function NodeRow({ health }: { health: HealthState }) {
  const up = nodesUp(health);
  return (
    <ul className="node-row">
      {NODES.map((node, position) => {
        const isUp = up?.includes(node);
        const state = isUp === undefined ? "unknown" : isUp ? "up" : "down";
        return (
          <li key={node} className={`node is-${state}`}>
            <NodePiece node={position} up={isUp} />
            <span className="node-name">{nodeName(node)}</span>
            <span className="node-state">
              {isUp === true && <CheckIcon />}
              {isUp === false && <CrossIcon />}
              {isUp === undefined ? (health === "loading" ? "Checking" : "Unknown") : isUp ? "Up" : "Down"}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
