import { plainName } from "../fileName";
import { formatSize } from "../format";
import { nameList, NODES } from "../nodes";
import { isRunning, type Upload } from "../uploads";
import { BatchLine } from "./BatchLine";
import { FileName } from "./FileName";
import { CheckIcon, WarningIcon } from "./icons";
import { UploadPicture } from "./UploadPicture";

function Facts({ upload }: { upload: Upload }) {
  if (!upload.progress) return null;
  const { chunks, locked, stored, piecesOn } = upload.progress;
  const pieces = Object.values(piecesOn).reduce((sum, count) => sum + count, 0);
  const short = NODES.filter((node) => (piecesOn[node] ?? 0) < stored);
  return (
    <>
      <dl className="upload-facts">
        <div>
          <dt>Locked in this browser</dt>
          <dd>
            {locked} of {chunks} parts
          </dd>
        </div>
        <div>
          <dt>Split and stored</dt>
          <dd>
            {stored} of {chunks} parts
          </dd>
        </div>
        <div>
          <dt>Confirmed by the nodes</dt>
          <dd>
            {pieces} of {chunks * NODES.length} pieces
          </dd>
        </div>
      </dl>
      {short.length > 0 && (
        <p className="problem">
          <WarningIcon /> {nameList(short)} did not store every piece. The other nodes have enough
          to open the file, and a repair can add what is missing.
        </p>
      )}
    </>
  );
}

function UploadState({ upload }: { upload: Upload }) {
  if (upload.state === "waiting") return `Waiting, ${formatSize(upload.size)}`;
  if (upload.state === "working") return "Uploading";
  if (upload.state === "cancelled") return "Cancelled. Its space is free again.";
  if (upload.state === "saved") {
    return (
      <>
        <CheckIcon /> Saved
      </>
    );
  }
  return (
    <>
      <WarningIcon /> Not saved. {upload.problem}
    </>
  );
}

function CancelButton({ upload, onCancel }: { upload: Upload; onCancel: (ids: number[]) => void }) {
  if (!isRunning(upload)) return null;
  return (
    <button
      type="button"
      className="button is-plain is-small"
      onClick={() => {
        onCancel([upload.id]);
      }}
    >
      Cancel<span className="visually-hidden"> the upload of {plainName(upload.name)}</span>
    </button>
  );
}

function outcome(uploads: Upload[]): string {
  const last = uploads.findLast((upload) => !isRunning(upload));
  if (!last) return "";
  const name = plainName(last.name);
  if (last.state === "cancelled") return `The upload of ${name} is cancelled.`;
  return last.state === "saved" ? `${name} is saved.` : `${name} was not saved.`;
}

interface UploadPanelProps {
  uploads: Upload[];
  up: string[] | undefined;
  busy: boolean;
  onCancel: (ids: number[]) => void;
  onTryAgain: (ids: number[]) => void;
  onClear: () => void;
}

export function UploadPanel({ uploads, up, busy, onCancel, onTryAgain, onClear }: UploadPanelProps) {
  const shown =
    uploads.find(({ state }) => state === "working") ??
    uploads.findLast((upload) => !isRunning(upload));
  // A single file has a line of its own. Files that were chosen together share one.
  const others = uploads.filter((upload) => upload !== shown && !upload.batch);
  const batches = [...Map.groupBy(uploads, (upload) => upload.batch?.id)].filter(([id]) => id !== undefined);
  return (
    <section className="panel upload-panel" aria-label="Uploads">
      <div className={`upload-title is-${shown?.state ?? "idle"}`}>
        <h2>{shown ? <FileName name={shown.name} /> : "No upload is running"}</h2>
        {shown && (
          <span className="upload-state">
            <UploadState upload={shown} />
          </span>
        )}
      </div>
      <UploadPicture upload={shown} up={up} />
      {shown && !shown.batch && <CancelButton upload={shown} onCancel={onCancel} />}
      {shown ? (
        <Facts upload={shown} />
      ) : (
        <p className="quiet">When you upload, this shows each piece arrive at its node.</p>
      )}
      {batches.map(([id, files]) => (
        <BatchLine key={id} uploads={files} onCancel={onCancel} onTryAgain={onTryAgain} />
      ))}
      {others.length > 0 && (
        <ul className="upload-list">
          {others.map((upload) => (
            <li key={upload.id} className={`is-${upload.state}`}>
              <span className="upload-name">
                <FileName name={upload.name} />
              </span>
              <span className="upload-state">
                <UploadState upload={upload} />
              </span>
              <CancelButton upload={upload} onCancel={onCancel} />
            </li>
          ))}
        </ul>
      )}
      <p role="status" className="visually-hidden">
        {outcome(uploads.filter(({ batch }) => !batch))}
      </p>
      {uploads.length > 0 && !busy && (
        <button type="button" className="button is-plain" onClick={onClear}>
          Clear this list
        </button>
      )}
    </section>
  );
}
