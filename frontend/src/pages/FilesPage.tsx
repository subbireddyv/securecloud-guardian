import { useCallback, useEffect, useRef, useState } from "react";

import type { ListedFile, Session } from "../api";
import { Dialog } from "../components/Dialog";
import { DropZone } from "../components/DropZone";
import { FileName } from "../components/FileName";
import { FileTable } from "../components/FileTable";
import { UploadIcon, WarningIcon } from "../components/icons";
import { NodeList } from "../components/NodeList";
import { Stats } from "../components/Stats";
import { UploadPanel } from "../components/UploadPanel";
import { nameMatches, savedName } from "../fileName";
import { count } from "../format";
import { describeError, sessionEnded } from "../messages";
import {
  fileSafety,
  nameList,
  NODES,
  NODES_TO_READ,
  NODES_TO_SAVE,
  nodesUp,
  type HealthState,
} from "../nodes";
import { useUploads } from "../uploads";

const LARGE_FILE = 100 * 1024 * 1024;

function saveToDisk(content: Blob, name: string): void {
  const url = URL.createObjectURL(content);
  const link = document.createElement("a");
  link.href = url;
  link.download = savedName(name);
  link.click();
  // The browser needs the address until it has started the download.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

function without<T>(all: Record<string, T>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
}

interface Warning {
  title: string;
  text: string;
}

/** What is wrong, and if the files are safe. Uses the node health and the recorded pieces. */
function findWarning(health: HealthState, files: ListedFile[]): Warning | undefined {
  if (health === "loading") return undefined;
  const up = nodesUp(health);
  if (!up || typeof health === "string") {
    return {
      title: "The server cannot be reached",
      text: "Your files are not changed by this. The page checks again every 10 seconds.",
    };
  }
  const down = NODES.filter((node) => !up.includes(node));
  const reachable = files.map((file) => fileSafety(file.missingPieces, up).reachable);
  const closed = reachable.filter((pieces) => pieces < NODES_TO_READ).length;
  if (down.length) {
    const title = `${nameList(down)} ${down.length === 1 ? "is" : "are"} down`;
    const saving = up.length < NODES_TO_SAVE ? " Uploads wait until 4 nodes are up." : " You can still upload.";
    if (closed) {
      const which = closed === files.length ? "Your files" : `${String(closed)} of your ${count(files.length, "file")}`;
      return { title, text: `${which} cannot be opened until more nodes are back.${saving}` };
    }
    const spare = reachable.includes(NODES_TO_READ) ? " No spare piece is left until a node is back." : "";
    const safe = files.length
      ? `Your files are safe. The other nodes have enough pieces to open each one.${spare}`
      : "";
    return { title, text: safe + saving };
  }
  if (health.status === "down") {
    return {
      title: "Part of the server is down",
      text: "All nodes are up, but the app cannot work right now. Your stored pieces are not changed by this.",
    };
  }
  const incomplete = files.filter((file) => file.missingPieces.length).length;
  if (!incomplete) return undefined;
  return {
    title: `${count(incomplete, "file")} without all 5 pieces`,
    text: `${incomplete === 1 ? "It" : "They"} can be opened if 3 pieces are left. The person who runs the server can add the rest with a repair.`,
  };
}

type Question =
  | { kind: "upload"; files: File[] }
  | { kind: "download"; file: ListedFile }
  | { kind: "delete"; file: ListedFile };

interface FilesPageProps {
  hidden: boolean;
  session: Session;
  health: HealthState;
  checkedAt: Date | undefined;
  onSessionEnded: (message: string) => void;
}

export function FilesPage({ hidden, session, health, checkedAt, onSessionEnded }: FilesPageProps) {
  const [files, setFiles] = useState<ListedFile[]>();
  const [listProblem, setListProblem] = useState<string>();
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [downloads, setDownloads] = useState<Record<string, { done: number; total: number }>>({});
  const [question, setQuestion] = useState<Question>();
  const [search, setSearch] = useState("");
  const listTitle = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const up = nodesUp(health);
  const upKey = up?.join();

  const refresh = useCallback(
    () =>
      session.listFiles().then(
        (list) => {
          setFiles(list);
          setListProblem(undefined);
        },
        (error: unknown) => {
          const problem = describeError(error);
          setListProblem(problem);
          if (sessionEnded(error)) onSessionEnded(problem);
        },
      ),
    [session, onSessionEnded],
  );

  useEffect(() => {
    if (session.role === "admin") return;
    // A node that comes or goes is a good moment to ask again which pieces are stored.
    void refresh();
  }, [refresh, session, upKey]);

  const { uploads, busy, add, clearFinished } = useUploads(session, () => void refresh(), onSessionEnded);

  const attempt = async (file: ListedFile, action: () => Promise<void>) => {
    setProblems((all) => without(all, file.id));
    try {
      await action();
    } catch (error) {
      const problem = describeError(error);
      setProblems((all) => ({ ...all, [file.id]: problem }));
      if (sessionEnded(error)) onSessionEnded(problem);
    }
  };

  const download = (file: ListedFile) =>
    attempt(file, async () => {
      const total = file.opened?.details.chunks ?? 1;
      setDownloads((all) => ({ ...all, [file.id]: { done: 0, total } }));
      try {
        const { details, content } = await session.download(file, (done) => {
          setDownloads((all) => ({ ...all, [file.id]: { done, total } }));
        });
        saveToDisk(content, details.name);
      } finally {
        setDownloads((all) => without(all, file.id));
      }
    });

  const askBeforeUpload = (chosen: File[]) => {
    if (chosen.some(({ size }) => size > LARGE_FILE)) setQuestion({ kind: "upload", files: chosen });
    else add(chosen);
  };
  const askBeforeDownload = (file: ListedFile) => {
    if (file.size > LARGE_FILE) setQuestion({ kind: "download", file });
    else void download(file);
  };

  const answer = (asked: Question) => {
    setQuestion(undefined);
    if (asked.kind === "upload") add(asked.files);
    else if (asked.kind === "download") void download(asked.file);
    else {
      void attempt(asked.file, async () => {
        await session.deleteFile(asked.file.id);
        await refresh();
        // The button that had the focus is gone.
        listTitle.current?.focus();
      });
    }
  };

  const isSender = session.role === "sender";
  const warning = findWarning(health, files ?? []);
  const blocked = up
    ? up.length < NODES_TO_SAVE
      ? `Uploads need 4 nodes, and ${String(up.length)} are up.`
      : undefined
    : health === "unreachable"
      ? "The server cannot be reached."
      : undefined;
  // The search stays in this browser. The server cannot read the names anyway.
  const found = files?.filter(({ opened }) => !search.trim() || (opened && nameMatches(opened.details.name, search)));

  return (
    <main id={hidden ? undefined : "main"} className="files-page">
      <div className="page-title">
        <h1 tabIndex={-1}>My files</h1>
        {session.role !== "admin" && (
          <div className="page-tools">
            <label>
              <span className="visually-hidden">Search files</span>
              <input
                type="search"
                className="search"
                placeholder="Search files"
                autoComplete="off"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                }}
              />
            </label>
            {isSender && (
              <>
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
              </>
            )}
          </div>
        )}
      </div>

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

      <Stats session={session} files={files} health={health} />

      {isSender && (
        <div className="upload-area">
          <DropZone blocked={blocked} onFiles={askBeforeUpload} />
          <UploadPanel uploads={uploads} up={up} busy={busy} onClear={clearFinished} />
        </div>
      )}

      {session.role === "admin" ? (
        <p className="panel empty">Admin accounts cannot open or store files.</p>
      ) : (
        <section aria-labelledby="list">
          <h2 id="list" className="visually-hidden" ref={listTitle} tabIndex={-1}>
            Stored files
          </h2>
          {listProblem && (
            <p className="problem" role="alert">
              <WarningIcon /> {listProblem}{" "}
              <button type="button" className="button is-plain" onClick={() => void refresh()}>
                Try again
              </button>
            </p>
          )}
          {(files || !listProblem) && (
            <FileTable
              files={found}
              userId={session.userId}
              up={up}
              downloads={downloads}
              problems={problems}
              onDownload={askBeforeDownload}
              onDelete={(file) => {
                setQuestion({ kind: "delete", file });
              }}
            />
          )}
          <p role="status" className={files && !found?.length ? "panel empty" : ""}>
            {files?.length === 0
              ? isSender
                ? "No files yet. Drop one above to lock, split and store it."
                : "Nobody has shared a file with you yet."
              : found?.length === 0 && "No file has that name."}
          </p>
        </section>
      )}

      <section id="nodes" className="panel" aria-labelledby="nodes-title">
        <h2 id="nodes-title">Storage nodes</h2>
        <p className="quiet">
          Opening a file needs 3 nodes. Saving a new one needs 4.
          {checkedAt && ` Last answer at ${checkedAt.toLocaleTimeString("en-GB")}.`}
        </p>
        <NodeList health={health} />
      </section>

      {question && (
        <Dialog
          title={question.kind === "delete" ? "Delete this file?" : "This is a large file"}
          confirmLabel={{ upload: "Upload anyway", download: "Download anyway", delete: "Delete" }[question.kind]}
          danger={question.kind === "delete"}
          onCancel={() => {
            setQuestion(undefined);
          }}
          onConfirm={() => {
            answer(question);
          }}
        >
          {question.kind === "delete" ? (
            <p>
              <strong>
                {question.file.opened ? <FileName name={question.file.opened.details.name} /> : "This file"}
              </strong>{" "}
              is removed for you and for everyone you shared it with. This cannot be undone.
            </p>
          ) : (
            <p>
              Your browser locks and unlocks files in its own memory. For a file of 512 MB it may
              need about 2 GB. Close other tabs first, or this page may stop working.
            </p>
          )}
        </Dialog>
      )}
    </main>
  );
}
