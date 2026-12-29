import { useRef, useState } from "react";

import type { ListedFile, Session } from "../api";
import type { Chosen, ChosenFile } from "../chosenFiles";
import { ChosenDialog } from "../components/ChosenDialog";
import { Dialog } from "../components/Dialog";
import { DropZone } from "../components/DropZone";
import { FileName } from "../components/FileName";
import { FileTable } from "../components/FileTable";
import { FolderPath } from "../components/FolderPath";
import { UploadIcon } from "../components/icons";
import { LargeFileDialog } from "../components/LargeFileDialog";
import { Link } from "../components/Link";
import { LoadProblem, NodeWarning } from "../components/PageProblems";
import { RecoveryReminder } from "../components/RecoveryReminder";
import { SearchField } from "../components/SearchField";
import { ShareDialog } from "../components/ShareDialog";
import { Stats } from "../components/Stats";
import { UploadMenu } from "../components/UploadMenu";
import { UploadPanel } from "../components/UploadPanel";
import { nameMatches, plainName } from "../fileName";
import type { FilesState } from "../files";
import { existingPath, openFolder, type Folder } from "../folders";
import { count, isLarge } from "../format";
import { NODES_TO_SAVE, nodesUp, type HealthState } from "../nodes";
import type { useUploads } from "../uploads";

type Question =
  | { kind: "upload"; files: ChosenFile[] }
  | { kind: "folder"; chosen: Chosen }
  | { kind: "delete-folder"; folder: Folder }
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
  const [opened, setOpened] = useState<string[]>([]);
  const files = state.files?.filter(({ sender }) => sender.userId === session.userId);
  const path = files ? existingPath(files, opened) : opened;
  const isSearch = search.trim() !== "";
  // A search looks in all folders. Without one, only the open folder is shown.
  const shown = isSearch
    ? { folders: [], files: files?.filter((file) => file.opened && nameMatches(file.opened.details.name, search)) }
    : files && openFolder(files, path);
  const isEmpty = shown?.files?.length === 0 && !shown.folders.length;
  const blocked = whyBlocked(health);

  /** Everything goes into the open folder. */
  const upload = (chosen: ChosenFile[], name?: string) => {
    const batchName = name ?? (chosen.length > 1 ? "Chosen files" : undefined);
    uploads.add(chosen.map(({ file, folder }) => ({ file, folder: [...path, ...folder] })), batchName);
  };
  const askBeforeUpload = (chosen: Chosen) => {
    if (chosen.folders.length || chosen.refused.length || chosen.tooMany) {
      setQuestion({ kind: "folder", chosen });
    } else if (chosen.files.some(({ file }) => isLarge(file.size))) {
      setQuestion({ kind: "upload", files: chosen.files });
    } else if (chosen.files.length) upload(chosen.files);
  };
  const open = (folder: string[]) => {
    setOpened(folder);
    setSearch("");
    // The button that had the focus is gone.
    listTitle.current?.focus();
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
          <UploadMenu
            name="file"
            className="button"
            disabled={blocked !== undefined}
            onChosen={askBeforeUpload}
          >
            <UploadIcon /> Upload
          </UploadMenu>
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
      <RecoveryReminder session={session} account={state.account} />
      <Stats files={files} account={state.account} health={health} />
      <div className="upload-area">
        <DropZone blocked={blocked} onChosen={askBeforeUpload} />
        <UploadPanel
          uploads={uploads.uploads}
          up={nodesUp(health)}
          busy={uploads.busy}
          onCancel={uploads.cancel}
          onTryAgain={uploads.tryAgain}
          onClear={uploads.clearFinished}
        />
      </div>

      <section aria-labelledby="list">
        <h2 id="list" className="visually-hidden" ref={listTitle} tabIndex={-1}>
          {path.length && !isSearch ? `Files in ${path.map(plainName).join(", ")}` : "Stored files"}
        </h2>
        {!isSearch && <FolderPath path={path} onOpen={open} />}
        {isSearch && files?.some(({ folder }) => folder.length > 0) && (
          <p className="quiet search-note">Found in all folders:</p>
        )}
        {state.deleting && (
          <p role="status">
            Deleting file {state.deleting.done + 1} of {state.deleting.total}...
          </p>
        )}
        <LoadProblem text={state.listProblem} onRetry={() => void state.refresh()} />
        {(files || !state.listProblem) && (
          <FileTable
            files={shown?.files}
            folders={shown?.folders ?? []}
            showPlace={isSearch}
            fresh={state.fresh}
            onOpenFolder={({ name }) => {
              open([...path, name]);
            }}
            onDeleteFolder={(folder) => {
              setQuestion({ kind: "delete-folder", folder });
            }}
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
        <p role="status" className={isEmpty ? "panel empty" : ""}>
          {files?.length === 0
            ? "No files yet. Drop one above to lock, split and store it."
            : isEmpty && "No file has that name."}
        </p>
      </section>

      {question?.kind === "upload" && (
        <LargeFileDialog
          action="Upload"
          onCancel={close}
          onConfirm={() => {
            close();
            upload(question.files);
          }}
        />
      )}
      {question?.kind === "folder" && (
        <ChosenDialog
          chosen={question.chosen}
          account={state.account}
          into={path}
          onCancel={close}
          onConfirm={(chosen) => {
            close();
            const { folders } = question.chosen;
            upload(chosen, folders.length === 1 ? folders[0] : "Files and folders");
          }}
        />
      )}
      {question?.kind === "delete-folder" && (
        <Dialog
          title="Delete this folder?"
          confirmLabel={`Delete ${count(question.folder.files.length, "file")}`}
          danger
          onCancel={close}
          onConfirm={() => {
            close();
            void state.removeAll(question.folder.files).then(() => {
              listTitle.current?.focus();
            });
          }}
        >
          <p>
            <strong>
              <FileName name={question.folder.name} />
            </strong>{" "}
            has {count(question.folder.files.length, "file")}, also counting the folders inside it. All of
            them are deleted, for you and for everyone you shared them with. This cannot be undone.
          </p>
        </Dialog>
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
