import type { ListedFile } from "../api";
import { plainName, realType } from "../fileName";
import { formatDate, formatSize } from "../format";
import { fileSafety, NODES_TO_READ, type FileSafety } from "../nodes";
import { FileName } from "./FileName";
import { CheckIcon, CrossIcon, DeleteIcon, DownloadIcon, WarningIcon } from "./icons";
import { SplitFile } from "./SplitFile";

function SafetyLine({ safety }: { safety: FileSafety | undefined }) {
  if (!safety) {
    return (
      <p className="safety">
        <WarningIcon /> The nodes did not answer, so the state is unknown.
      </p>
    );
  }
  const { reachable, stored } = safety;
  if (reachable < NODES_TO_READ) {
    return (
      <p className="safety is-bad">
        <CrossIcon />{" "}
        {stored < NODES_TO_READ
          ? "Lost. Fewer than 3 good pieces are left."
          : `Cannot be opened now. Only ${String(reachable)} of 5 pieces can be reached. It opens again when more nodes are back.`}
      </p>
    );
  }
  if (reachable === NODES_TO_READ) {
    return (
      <p className="safety is-warning">
        <WarningIcon /> Can be opened, but no spare piece is left. 3 of 5 can be reached.
      </p>
    );
  }
  return (
    <p className="safety is-good">
      <CheckIcon /> Safe. {reachable} of 5 pieces can be reached.
    </p>
  );
}

interface FileCardProps {
  file: ListedFile;
  isOwner: boolean;
  /** Undefined if the state of the nodes is unknown. */
  up: string[] | undefined;
  download: { done: number; total: number } | undefined;
  problem: string | undefined;
  onDownload: () => void;
  onDelete: () => void;
}

export function FileCard({ file, isOwner, up, download, problem, onDownload, onDelete }: FileCardProps) {
  const safety = up && fileSafety(file.missingPieces, up);
  const details = file.opened?.details;
  const label = details ? plainName(details.name) : "the damaged file";
  return (
    <li className="card">
      <div className="card-picture">
        <SplitFile pieces={safety?.pieces ?? ["down", "down", "down", "down", "down"]} spread={!download} />
        {details && <span className="type">{realType(details.name) ?? "No type"}</span>}
      </div>
      <h3>{details ? <FileName name={details.name} /> : "This file cannot be read"}</h3>
      <p className="quiet">
        {formatSize(details?.size ?? file.size)}, {formatDate(file.createdAt)}
        {!isOwner && `, from ${file.senderUsername}`}
      </p>
      {details ? (
        <SafetyLine safety={safety} />
      ) : (
        <p className="safety is-bad">
          <CrossIcon /> Its name or key was damaged or changed, so it will not be opened.
        </p>
      )}
      <div role="alert">
        {problem && (
          <p className="problem">
            <WarningIcon /> {problem}
          </p>
        )}
      </div>
      {download && (
        <div className="card-progress">
          <progress max={download.total} value={download.done} aria-label={`Unlocking ${label}`} />
          <span>
            {download.done} of {download.total} parts unlocked
          </span>
        </div>
      )}
      <div className="card-actions">
        {details && (
          // Not "disabled" during a download, because that would take the keyboard focus away.
          <button
            type="button"
            className="button"
            aria-disabled={download !== undefined}
            onClick={() => {
              if (!download) onDownload();
            }}
          >
            <DownloadIcon /> Download<span className="visually-hidden"> {label}</span>
          </button>
        )}
        {isOwner && (
          <button type="button" className="button is-plain" onClick={onDelete}>
            <DeleteIcon /> Delete<span className="visually-hidden"> {label}</span>
          </button>
        )}
      </div>
    </li>
  );
}
