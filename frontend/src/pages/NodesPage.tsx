import { NodeList } from "../components/NodeList";
import { NodeWarning } from "../components/PageProblems";
import type { HealthState } from "../nodes";

interface NodesPageProps {
  health: HealthState;
  checkedAt: Date | undefined;
}

export function NodesPage({ health, checkedAt }: NodesPageProps) {
  return (
    <main id="main" className="page">
      <h1 tabIndex={-1}>Storage nodes</h1>
      <NodeWarning health={health} files={[]} />
      <section className="panel" aria-labelledby="nodes-title">
        <h2 id="nodes-title">State of the five nodes</h2>
        <p className="quiet">
          The page asks every 10 seconds.
          {checkedAt && ` Last answer at ${checkedAt.toLocaleTimeString("en-GB")}.`}
        </p>
        <NodeList health={health} />
      </section>
      <section className="panel text-panel" aria-labelledby="pieces-title">
        <h2 id="pieces-title">How files are stored</h2>
        <p>
          Your browser encrypts a file before it leaves. The server splits each encrypted part into
          five pieces and puts one on each node. No node can read a file.
        </p>
        <p>
          <strong>Opening a file needs 3 nodes.</strong> So two nodes can fail and every file can
          still be opened.
        </p>
        <p>
          <strong>Saving a new file needs 4 nodes.</strong> So a new file always starts with at least
          one spare piece.
        </p>
        <p className="quiet">
          All five nodes run on one computer. They are not a backup if that computer is lost.
        </p>
      </section>
    </main>
  );
}
