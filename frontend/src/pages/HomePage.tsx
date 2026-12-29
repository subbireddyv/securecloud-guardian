import { useRef } from "react";

import { HeroPicture } from "../components/HeroPicture";
import { Link } from "../components/Link";
import { BrowserPicture, SharePicture, ThreePiecesPicture } from "../components/pictures";
import { SpotlightCard } from "../components/SpotlightCard";
import { useReveal } from "../motion";
import { NODES_TO_READ, NODES_TO_SAVE, nodesUp, type HealthState } from "../nodes";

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

const FEATURES = [
  {
    title: "Encrypted in your browser",
    text: "The server stores your file and its name, but it can read neither.",
    Picture: BrowserPicture,
  },
  {
    title: "Two nodes can fail",
    text: "Any three of the five pieces rebuild the whole file.",
    Picture: ThreePiecesPicture,
  },
  {
    title: "Share with one person",
    text: "The file key is locked for them alone. Stop new downloads at any time.",
    Picture: SharePicture,
  },
];

const STEPS = [
  ["Lock", "Your browser makes a new key and encrypts the file."],
  ["Split", "Each locked part becomes five pieces."],
  ["Store", "Every piece goes to a different node."],
  ["Open", "Your browser checks the file, then unlocks it."],
] as const;

interface HomePageProps {
  health: HealthState;
  checkedAt: Date | undefined;
}

export function HomePage({ health, checkedAt }: HomePageProps) {
  const page = useRef<HTMLElement>(null);
  useReveal(page);
  return (
    <main ref={page} id="main" className="home">
      <section className="hero">
        <h1 tabIndex={-1}>
          Your files, locked before <span className="glow-text">they leave you</span>
        </h1>
        <p className="lead">
          Every file is encrypted in your browser and split across five storage nodes. Any three can
          bring it back.
        </p>
        <div className="hero-actions">
          <Link className="button is-glowing" href="/files">
            Open my files
          </Link>
          <Link className="button is-plain" href="/signup">
            Create an account
          </Link>
          <a className="button is-plain" href="#how">
            See how it works
          </a>
        </div>
        <HeroPicture health={health} />
        <p className="hero-status">
          <span role="status">{nodeSummary(health)}</span>
          {checkedAt && ` Last answer at ${checkedAt.toLocaleTimeString("en-GB")}.`}
        </p>
      </section>

      <section id="features" className="reveal" aria-labelledby="features-title">
        <h2 id="features-title">Private by design, even from the server</h2>
        <ul className="features">
          {FEATURES.map(({ title, text, Picture }) => (
            <SpotlightCard key={title}>
              <Picture />
              <div className="feature-text">
                <h3>{title}</h3>
                <p>{text}</p>
              </div>
            </SpotlightCard>
          ))}
        </ul>
      </section>

      <section id="how" className="reveal" aria-labelledby="how-title">
        <h2 id="how-title" className="visually-hidden">
          How it works
        </h2>
        <ol className="steps">
          {STEPS.map(([title, text]) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="limits" className="limits reveal" aria-labelledby="limits-title">
        <h2 id="limits-title">What it cannot protect against</h2>
        <p>
          A server that sends bad code, a device with malware, losing both your password and recovery
          code, and people who already saved a copy. All five nodes run on one computer, so they are
          not a backup.
        </p>
      </section>

      <footer>
        <a href="https://doi.org/10.32628/IJSRSET24116162">Related paper (2024)</a>
      </footer>
    </main>
  );
}
