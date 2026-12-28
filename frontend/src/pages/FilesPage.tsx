import { useCallback, useEffect, useRef, useState } from "react";

import type { ListedFile, Session } from "../api";
import { Dialog } from "../components/Dialog";
import { DropZone } from "../components/DropZone";
import { FileCard } from "../components/FileCard";
import { FileName } from "../components/FileName";
import { CheckIcon, WarningIcon } from "../components/icons";
import { NodeRow } from "../components/NodeRow";
import { UploadPanel } from "../components/UploadPanel";
import { savedName } from "../fileName";
import { formatSize } from "../format";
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

function count(number: number, what: string): string {
  return `${String(number)} ${what}${number === 1 ? "" : "s"}`;
}

function without<T>(all: Record<string, T>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
}

interface Statement {
  good: boolean;
  title: string;
  text: string;
}

/** Says if the files are safe, from the node health and the pieces that the server has recorded. */
function statement(health: HealthState, files: ListedFile[]): Statement | undefined {
  if (health === "loading") return undefined;
  const up = nodesUp(health);
  if (!up || typeof health === "string") {
    return {
      good: false,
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
      return { good: false, title, text: `${which} cannot be opened until more nodes are back.${saving}` };
    }
    const spare = reachable.includes(NODES_TO_READ) ? " No spare piece is left until a node is back." : "";
    const safe = files.length
      ? `Your files are safe. The other nodes have enough pieces to open each one.${spare}`
      : "";
    return { good: false, title, text: safe + saving };
  }
  if (health.status === "down") {
    return {
      good: false,
      title: "Part of the server is down",
      text: "All nodes are up, but the app cannot work right now. Your stored pieces are not changed by this.",
    };
  }
  const incomplete = files.filter((file) => file.missingPieces.length).length;
  if (incomplete) {
    return {
      good: false,
      title: `${count(incomplete, "file")} without all 5 pieces`,
      text: `${incomplete === 1 ? "It" : "They"} can be opened if 3 pieces are left. The person who runs the server can add the rest with a repair.`,
    };
  }
  return {
    good: true,
    title: "All 5 nodes are up",
    text: files.length ? "Every piece of every file can be reached." : "They are ready for your first file.",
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
  onSessionEnded: (message: string) => void;
}

export function FilesPage({ hidden, session, health, onSessionEnded }: FilesPageProps) {
  const [files, setFiles] = useState<ListedFile[]>();
  const [listProblem, setListProblem] = useState<string>();
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [downloads, setDownloads] = useState<Record<string, { done: number; total: number }>>({});
  const [question, setQuestion] = useState<Question>();
  const listTitle = useRef<HTMLHeadingElement>(null);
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

  const state = statement(health, files ?? []);
  const blocked = up
    ? up.length < NODES_TO_SAVE
      ? `Uploads need 4 nodes, and ${String(up.length)} are up.`
      : undefined
    : health === "unreachable"
      ? "The server cannot be reached."
      : undefined;

  return (
    <main id={hidden ? undefined : "main"} hidden={hidden}>
      <div className="band files-band">
        <div className="files-title">
          <h1 tabIndex={-1}>My files</h1>
          {files && (
            <p className="lead">
              {files.length
                ? `${count(files.length, "file")}, ${formatSize(files.reduce((sum, { size }) => sum + size, 0))}`
                : "Nothing here yet"}
            </p>
          )}
        </div>
        {session.role === "sender" && <DropZone blocked={blocked} onFiles={askBeforeUpload} />}
      </div>

      <div className="section files-section">
        {uploads.length > 0 && <UploadPanel uploads={uploads} busy={busy} onClear={clearFinished} />}

        <section className={`files-health ${state?.good === false ? "is-warning" : ""}`} aria-labelledby="health">
          <div role="status">
            <h2 id="health">
              {state && (state.good ? <CheckIcon /> : <WarningIcon />)} {state?.title ?? "Asking the nodes..."}
            </h2>
            <p>{state?.text}</p>
          </div>
          <NodeRow health={health} />
        </section>

        {session.role === "admin" ? (
          <p className="empty">Admin accounts cannot open or store files.</p>
        ) : (
          <section aria-labelledby="list">
            <h2 id="list" ref={listTitle} tabIndex={-1}>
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
            {!files && !listProblem && <p className="empty">Unlocking your file names...</p>}
            {files?.length === 0 && (
              <p className="empty">
                {session.role === "sender"
                  ? "No files yet. Drop one in the blue area above to lock, split and store it."
                  : "Nobody has shared a file with you yet."}
              </p>
            )}
            <ul className="cards">
              {files?.map((file) => (
                <FileCard
                  key={file.id}
                  file={file}
                  isOwner={file.senderId === session.userId}
                  up={up}
                  download={downloads[file.id]}
                  problem={problems[file.id]}
                  onDownload={() => {
                    askBeforeDownload(file);
                  }}
                  onDelete={() => {
                    setQuestion({ kind: "delete", file });
                  }}
                />
              ))}
            </ul>
          </section>
        )}
      </div>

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
