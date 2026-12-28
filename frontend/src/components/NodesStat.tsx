import { nameList, NODES, nodesUp, nodeState, type HealthState } from "../nodes";
import { Stat } from "./Stat";

export function NodesStat({ health }: { health: HealthState }) {
  const up = nodesUp(health);
  const down = NODES.filter((node) => up && !up.includes(node));
  return (
    <Stat
      name="Storage nodes"
      value={up ? `${String(up.length)} of 5 up` : health === "loading" ? undefined : "Unknown"}
    >
      <span className="node-bars" aria-hidden="true">
        {NODES.map((node) => (
          <span key={node} className={`is-${nodeState(node, up)}`} />
        ))}
      </span>
      <span className="quiet">
        {up && (down.length ? `${nameList(down)} ${down.length === 1 ? "is" : "are"} down` : "All nodes answer")}
      </span>
    </Stat>
  );
}
