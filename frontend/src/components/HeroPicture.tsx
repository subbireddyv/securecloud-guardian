import { NODES, nodeName, nodesUp, nodeState, STATE_NAMES, type HealthState } from "../nodes";
import { BeamField, type BeamLine } from "./BeamField";
import { Machine } from "./Machine";
import { MotionButton } from "./MotionButton";
import { PageIcon, PadlockIcon } from "./pictures";

/** Shows how a file is stored. The state of the nodes is real, so no beam goes to one that is down. */
export function HeroPicture({ health }: { health: HealthState }) {
  const up = nodesUp(health);
  const lines: BeamLine[] = [
    { from: "file", to: "lock", state: "moving", parcel: "page" },
    ...NODES.map((node): BeamLine => {
      const state = nodeState(node, up);
      if (state === "up") return { from: "lock", to: node, state: "moving", parcel: "piece" };
      return { from: "lock", to: node, state: state === "down" ? "broken" : "still" };
    }),
  ];
  return (
    <div className="hero-stage">
      <MotionButton />
      <BeamField
        lines={lines}
        className="hero-picture"
        role="img"
        aria-label="A file is encrypted in the browser, then beams of light carry its five pieces to five storage nodes."
      >
        <div className="hero-item">
          <div className="hero-file" data-point="file">
            <PageIcon />
          </div>
          <span>Your file</span>
        </div>
        <div className="hero-item">
          <div className="hero-lock" data-point="lock">
            <PadlockIcon />
          </div>
          <span>Locked in your browser</span>
        </div>
        <div className="hero-nodes">
          {NODES.map((node) => {
            const state = nodeState(node, up);
            return (
              <div key={node} className={`hero-node is-${state}`} data-point={node}>
                <Machine state={state} />
                <span>
                  <strong>{nodeName(node)}</strong>
                  <small>{health === "loading" ? "Checking" : STATE_NAMES[state]}</small>
                </span>
              </div>
            );
          })}
        </div>
      </BeamField>
    </div>
  );
}
