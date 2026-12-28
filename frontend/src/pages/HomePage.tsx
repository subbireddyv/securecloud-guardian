import { useEffect, useRef, useState, type ReactNode } from "react";

import { ReplayIcon } from "../components/icons";
import { Link } from "../components/Link";
import { NodeRow } from "../components/NodeRow";
import { LockedPage, NodePiece, OpenPage, SplitFile } from "../components/SplitFile";
import { StoryPicture } from "../components/StoryPicture";
import { NODES, NODES_TO_READ, NODES_TO_SAVE, nodesUp, type HealthState, type PieceState } from "../nodes";

const ALL_READY: PieceState[] = ["ready", "ready", "ready", "ready", "ready"];
const THREE_READY: PieceState[] = ["ready", "missing", "ready", "ready", "missing"];

function nodeSummary(health: HealthState): string {
  const up = nodesUp(health);
  if (health === "loading") return "Asking the nodes...";
  if (!up || typeof health === "string") return "The server cannot be reached, so the state of the nodes is unknown.";
  const count = `${String(up.length)} of 5 nodes are up.`;
  if (up.length < NODES_TO_READ) return `${count} Files cannot be opened until at least 3 are up.`;
  if (health.status === "down") return `${count} But another part of the server is down, so the app does not work right now.`;
  if (up.length < NODES_TO_SAVE) return `${count} Files can be opened, but not uploaded.`;
  if (up.length < 5) return `${count} Files can still be opened and uploaded.`;
  return "All 5 nodes are up.";
}

/** Marks the element once it is on the screen, which starts its animation in the styles. */
function useSeen<T extends Element>() {
  const element = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!element.current) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) setSeen(true);
      },
      { threshold: 0.5 },
    );
    observer.observe(element.current);
    return () => {
      observer.disconnect();
    };
  }, []);
  return [element, seen] as const;
}

function Step({ title, text, picture }: { title: string; text: string; picture: (seen: boolean) => ReactNode }) {
  const [element, seen] = useSeen<HTMLLIElement>();
  return (
    <li ref={element} className={`step ${seen ? "is-seen" : ""}`}>
      <div className="step-picture">{picture(seen)}</div>
      <h3>{title}</h3>
      <p>{text}</p>
    </li>
  );
}

function PagePicture({ children }: { children: ReactNode }) {
  return (
    <svg className="split-file" viewBox="-26 -8 152 146" aria-hidden="true">
      {children}
    </svg>
  );
}

function Steps() {
  return (
    <ol className="steps">
      <Step
        title="Lock"
        text="Your browser encrypts the file and its name. The key never leaves the browser unprotected."
        picture={() => (
          <PagePicture>
            <LockedPage />
            <g className="step-open">
              <OpenPage />
            </g>
          </PagePicture>
        )}
      />
      <Step
        title="Split"
        text="The server gets only locked data. It turns every part of the file into 5 pieces."
        picture={(seen) => <SplitFile pieces={ALL_READY} spread={seen} />}
      />
      <Step
        title="Store"
        text="Each piece goes to a different storage node. No node holds enough to rebuild a file."
        picture={() => (
          <div className="step-nodes">
            {NODES.map((node, position) => (
              <NodePiece key={node} node={position} up />
            ))}
          </div>
        )}
      />
      <Step
        title="Open"
        text="Any 3 pieces are enough to rebuild the locked file. Your browser checks it and unlocks it."
        picture={() => <SplitFile pieces={THREE_READY} />}
      />
    </ol>
  );
}

const LIMITS = [
  [
    "A server that sends bad code",
    "Your browser runs the code that the server sends. Whoever controls the server could change that code to steal your password and files.",
  ],
  [
    "Losing both your password and your recovery code",
    "Nobody can open your files then. Not even an admin.",
  ],
  [
    "Someone who already had access",
    "They may have saved a copy. Removing them stops only new downloads.",
  ],
  [
    "Losing this one computer",
    "All 5 nodes and the database run on the same machine. The nodes show the method, but they are not a backup.",
  ],
  [
    "Problems on your own device",
    "Harmful software, a bad browser extension or an unlocked screen can show your files to others.",
  ],
] as const;

interface HomePageProps {
  health: HealthState;
  checkedAt: Date | undefined;
}

export function HomePage({ health, checkedAt }: HomePageProps) {
  const [round, setRound] = useState(0);
  return (
    <main id="main">
      <section className="band hero">
        <div className="hero-text">
          <h1 tabIndex={-1}>Your file is locked, then split in five.</h1>
          <p className="lead">
            SecureCloud Guardian encrypts files in your browser. The server stores only locked
            pieces, on five separate nodes.
          </p>
          <Link className="button is-yellow" href="/files">
            Open my files
          </Link>
          <p className="hero-note">Accounts are by invite only.</p>
        </div>
        <div className="hero-picture">
          <StoryPicture key={round} />
          <button
            type="button"
            className="replay"
            onClick={() => {
              setRound(round + 1);
            }}
          >
            <ReplayIcon /> Play again
          </button>
        </div>
      </section>

      <section className="section" aria-labelledby="how">
        <h2 id="how">How it works</h2>
        <Steps />
      </section>

      <section className="section live" aria-labelledby="live">
        <div className="live-text">
          <h2 id="live">The nodes right now</h2>
          <p role="status" className="lead">
            {nodeSummary(health)}
          </p>
          <p className="quiet">
            Opening a file needs 3 nodes. Saving a new one needs 4.
            {checkedAt && ` Last answer at ${checkedAt.toLocaleTimeString("en-GB")}.`}
          </p>
        </div>
        <NodeRow health={health} />
      </section>

      <section className="limits" aria-labelledby="limits">
        <div className="limits-inner">
          <h2 id="limits">What it does not protect against</h2>
          <dl>
            {LIMITS.map(([term, text]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>
      <footer className="footer">
        <p>
          <a href="https://doi.org/10.32628/IJSRSET24116162">Related paper (2024)</a>
        </p>
      </footer>
    </main>
  );
}
