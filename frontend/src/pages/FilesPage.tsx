import { useRef, useState } from "react";

import type { ListedFile, Session } from "../api";
import { Dialog } from "../components/Dialog";
import { DropZone } from "../components/DropZone";
import { FileName } from "../components/FileName";
import { FileTable } from "../components/FileTable";
import { UploadIcon } from "../components/icons";
import { LargeFileDialog } from "../components/LargeFileDialog";
import { Link } from "../components/Link";
import { LoadProblem, NodeWarning } from "../components/PageProblems";
import { SearchField } from "../components/SearchField";
import { ShareDialog } from "../components/ShareDialog";
import { Stats } from "../components/Stats";
import { UploadPanel } from "../components/UploadPanel";
import { nameMatches } from "../fileName";
import type { FilesState } from "../files";
import { isLarge } from "../format";
import { NODES_TO_SAVE, nodesUp, type HealthState } from "../nodes";
import type { useUploads } from "../uploads";

type Question =
  | { kind: "upload"; files: File[] }
  | { kind: "download"; file: ListedFile }
  | { kind: "delete"; file: ListedFile }
  | { kind: "share"; file: ListedFile };

function whyBlocked(health: HealthState): string | undefined {
  const up = nodesUp(health);
  if (up) {
    return up.length < NODES_TO_SAVE ? `Uploads need 4 nodes, and ${String(up.length)} are up.` : undefined;
  }
  return health === "unreachable" ? "The server cannot be reached." : undefined;
}

interface FilesPageProps {
  session: Session;
  state: FilesState;
  uploads: ReturnType<typeof useUploads>;
  health: HealthState;
  onError: (error: unknown) => string;
}

export function FilesPage({ session, state, uploads, health, onError }: FilesPageProps) {
  const [question, setQuestion] = useState<Question>();
  const [search, setSearch] = useState("");
  const listTitle = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const files = state.files?.filter(({ sender }) => sender.userId === session.userId);
  const found = files?.filter(
    ({ opened }) => !search.trim() || (opened && nameMatches(opened.details.name, search)),
  );
  const blocked = whyBlocked(health);

  const askBeforeUpload = (chosen: File[]) => {
    if (chosen.some(({ size }) => isLarge(size))) setQuestion({ kind: "upload", files: chosen });
    else uploads.add(chosen);
  };
  const close = () => {
    setQuestion(undefined);
  };

  return (
    <main id="main" className="page">
      <div className="page-title">
        <h1 tabIndex={-1}>My files</h1>
        <div className="page-tools">
          <SearchField label="Search files" value={search} onChange={setSearch} />
          <button
            type="button"
            className="button"
            disabled={blocked !== undefined}
            onClick={() => fileInput.current?.click()}
          >
            <UploadIcon /> Upload
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            data-testid="file-input"
            onChange={(event) => {
              askBeforeUpload([...(event.target.files ?? [])]);
              // Lets the same file be chosen again.
              event.target.value = "";
            }}
          />
        </div>
      </div>
      <NodeWarning health={health} files={files ?? []} />
      {state.account && !(state.account.firstName && state.account.email && state.account.phone) && (
        <p className="panel">
          Your account has no name, email or phone number yet.{" "}
          <Link href="/account">Add them on the Account page</Link>. Then you can also log in with
          your email or phone.
        </p>
      )}
      <Stats files={files} account={state.account} health={health} />
      <div className="upload-area">
        <DropZone blocked={blocked} onFiles={askBeforeUpload} />
        <UploadPanel
          uploads={uploads.uploads}
          up={nodesUp(health)}
          busy={uploads.busy}
          onCancel={uploads.cancel}
          onClear={uploads.clearFinished}
        />
      </div>

      <section aria-labelledby="list">
        <h2 id="list" className="visually-hidden" ref={listTitle} tabIndex={-1}>
          Stored files
        </h2>
        <LoadProblem text={state.listProblem} onRetry={() => void state.refresh()} />
        {(files || !state.listProblem) && (
          <FileTable
            files={found}
            up={nodesUp(health)}
            downloads={state.downloads}
            problems={state.problems}
            onDownload={(file) => {
              if (isLarge(file.size)) setQuestion({ kind: "download", file });
              else void state.download(file);
            }}
            onShare={(file) => {
              setQuestion({ kind: "share", file });
            }}
            onDelete={(file) => {
              setQuestion({ kind: "delete", file });
            }}
          />
        )}
        <p role="status" className={files && !found?.length ? "panel empty" : ""}>
          {files?.length === 0
            ? "No files yet. Drop one above to lock, split and store it."
            : found?.length === 0 && "No file has that name."}
        </p>
      </section>

      {question?.kind === "upload" && (
        <LargeFileDialog
          action="Upload"
          onCancel={close}
          onConfirm={() => {
            close();
            uploads.add(question.files);
          }}
        />
      )}
      {question?.kind === "download" && (
        <LargeFileDialog
          action="Download"
          onCancel={close}
          onConfirm={() => {
            close();
            void state.download(question.file);
          }}
        />
      )}
      {question?.kind === "share" && (
        <ShareDialog
          session={session}
          file={question.file}
          onError={onError}
          onChanged={() => void state.refresh()}
          onClose={close}
        />
      )}
      {question?.kind === "delete" && (
        <Dialog
          title="Delete this file?"
          confirmLabel="Delete"
          danger
          onCancel={close}
          onConfirm={() => {
            close();
            void state.remove(question.file).then(() => {
              // The button that had the focus is gone.
              listTitle.current?.focus();
            });
          }}
        >
          <p>
            <strong>
              {question.file.opened ? <FileName name={question.file.opened.details.name} /> : "This file"}
            </strong>{" "}
            is removed for you and for everyone you shared it with. This cannot be undone.
          </p>
        </Dialog>
      )}
    </main>
  );
}
