import type { ListedFile } from "../api";
import { findWarning } from "../nodeWarning";
import type { HealthState } from "../nodes";
import { WarningIcon } from "./icons";

/** What is wrong with the nodes, and if the listed files are safe. */
export function NodeWarning({ health, files }: { health: HealthState; files: ListedFile[] }) {
  const warning = findWarning(health, files);
  return (
    <div role="status">
      {warning && (
        <section className="warning" aria-labelledby="warning">
          <WarningIcon />
          <div>
            <h2 id="warning">{warning.title}</h2>
            <p>{warning.text}</p>
          </div>
        </section>
      )}
    </div>
  );
}

/** Shown in place of a list that could not be loaded. */
export function LoadProblem({ text, onRetry }: { text: string | undefined; onRetry: () => void }) {
  if (!text) return null;
  return (
    <p className="problem" role="alert">
      <WarningIcon /> {text}{" "}
      <button type="button" className="button is-plain" onClick={onRetry}>
        Try again
      </button>
    </p>
  );
}
