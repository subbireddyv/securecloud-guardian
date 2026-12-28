import { plainName } from "../fileName";
import { formatSize } from "../format";
import { NODES, nameList } from "../nodes";
import type { Upload } from "../uploads";
import { FileName } from "./FileName";
import { CheckIcon, WarningIcon } from "./icons";
import { UploadPicture } from "./UploadPicture";

function Stage({ name, done, total, text }: { name: string; done: number; total: number; text: string }) {
  const complete = total > 0 && done === total;
  return (
    <li className={`stage ${complete ? "is-done" : ""}`}>
      <span className="stage-name">
        {name} {complete && <CheckIcon />}
      </span>
      <progress max={total || 1} value={done} aria-label={name} />
      <span className="stage-text">{text}</span>
    </li>
  );
}

function Stages({ upload }: { upload: Upload }) {
  const { chunks = 0, locked = 0, stored = 0, piecesOn = {} } = upload.progress ?? {};
  const pieces = Object.values(piecesOn).reduce((sum, count) => sum + count, 0);
  const short = NODES.filter((node) => (piecesOn[node] ?? 0) < stored);
  const parts = (count: number) => (chunks ? `${String(count)} of ${String(chunks)} parts` : "Waiting");
  return (
    <>
      <ol className="stages">
        <Stage name="Lock" done={locked} total={chunks} text={`${parts(locked)}, in this browser`} />
        <Stage name="Split" done={stored} total={chunks} text={`${parts(stored)}, 5 pieces each`} />
        <Stage
          name="Store"
          done={pieces}
          total={chunks * NODES.length}
          text={`${String(pieces)} of ${String(chunks * NODES.length)} pieces confirmed by the nodes`}
        />
      </ol>
      {short.length > 0 && (
        <p className="problem">
          <WarningIcon /> {nameList(short)} did not store every piece. The file is safe with the
          others, and a repair can add what is missing.
        </p>
      )}
    </>
  );
}

function outcome(uploads: Upload[]): string {
  const last = uploads.findLast(({ state }) => state === "saved" || state === "failed");
  if (!last) return "";
  const name = plainName(last.name);
  return last.state === "saved" ? `${name} is saved.` : `${name} was not saved.`;
}

interface UploadPanelProps {
  uploads: Upload[];
  busy: boolean;
  onClear: () => void;
}

export function UploadPanel({ uploads, busy, onClear }: UploadPanelProps) {
  const shown =
    uploads.find(({ state }) => state === "working") ??
    uploads.findLast(({ state }) => state === "saved" || state === "failed");
  return (
    <section className="upload-panel" aria-label="Uploads">
      {shown && (
        <>
          <UploadPicture key={shown.id} progress={shown.progress} />
          <div className="upload-facts">
            <h2>
              <FileName name={shown.name} />
            </h2>
            {shown.state === "failed" && !shown.progress ? null : <Stages upload={shown} />}
          </div>
        </>
      )}
      <ul className="upload-list">
        {uploads.map((upload) => (
          <li key={upload.id} className={`is-${upload.state}`}>
            <span className="upload-name">
              <FileName name={upload.name} />
            </span>
            <span className="upload-state">
              {upload.state === "waiting" && `Waiting, ${formatSize(upload.size)}`}
              {upload.state === "working" && "Uploading"}
              {upload.state === "saved" && (
                <>
                  <CheckIcon /> Saved
                </>
              )}
              {upload.state === "failed" && (
                <>
                  <WarningIcon /> Not saved. {upload.problem}
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p role="status" className="visually-hidden">
        {outcome(uploads)}
      </p>
      {!busy && (
        <button type="button" className="button is-plain" onClick={onClear}>
          Clear this list
        </button>
      )}
    </section>
  );
}
