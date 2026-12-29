import { useState } from "react";

import { plainName } from "../fileName";
import { count } from "../format";
import { isRunning, type Upload } from "../uploads";
import { FileName } from "./FileName";
import { CheckIcon, WarningIcon } from "./icons";

const SHOWN_FAILURES = 5;

interface BatchLineProps {
  uploads: Upload[];
  onCancel: (ids: number[]) => void;
  onTryAgain: (ids: number[]) => void;
}

const idsOf = (uploads: Upload[]) => uploads.map(({ id }) => id);

/** One line for all files that were chosen together, such as a folder. */
export function BatchLine({ uploads, onCancel, onTryAgain }: BatchLineProps) {
  const [showAll, setShowAll] = useState(false);
  const saved = uploads.filter(({ state }) => state === "saved").length;
  const failed = uploads.filter(({ state }) => state === "failed");
  const cancelled = uploads.some(({ state }) => state === "cancelled");
  const running = uploads.some(isRunning);
  const paused = uploads.some((upload) => isRunning(upload) && upload.paused);
  const name = uploads[0]?.batch?.name ?? "";
  const shown = showAll ? failed : failed.slice(0, SHOWN_FAILURES);
  return (
    <div className="batch">
      <div className="batch-line">
        <span className="upload-name">
          <FileName name={name} />
        </span>
        <strong>
          {!running && !failed.length && !cancelled && <CheckIcon />} {saved} of {count(uploads.length, "file")}
        </strong>
        {running && (
          <button
            type="button"
            className="button is-plain is-small"
            onClick={() => {
              onCancel(idsOf(uploads.filter(isRunning)));
            }}
          >
            Cancel<span className="visually-hidden"> the upload of {plainName(name)}</span>
          </button>
        )}
      </div>
      <progress max={uploads.length} value={saved} aria-label={`Files of ${plainName(name)} that are saved`} />
      {paused && <p className="quiet">Waiting, because the server takes 60 new files per minute.</p>}
      {!running && cancelled && <p>Cancelled. The files that were saved before stay.</p>}
      {failed.length > 0 && (
        <div className="problem">
          <p>
            <WarningIcon /> {count(failed.length, "file")} not saved:
          </p>
          <ul>
            {shown.map((upload) => (
              <li key={upload.id}>
                <FileName name={upload.name} />: {upload.problem}
              </li>
            ))}
          </ul>
          <div className="button-row">
            {failed.length > shown.length && (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setShowAll(true);
                }}
              >
                Show all {failed.length}
              </button>
            )}
            {!running && (
              <button
                type="button"
                className="button is-small"
                onClick={() => {
                  onTryAgain(idsOf(failed));
                }}
              >
                Try again
              </button>
            )}
          </div>
        </div>
      )}
      <p role="status" className="visually-hidden">
        {!running && `${String(saved)} of ${count(uploads.length, "file")} of ${plainName(name)} are saved.`}
      </p>
    </div>
  );
}
