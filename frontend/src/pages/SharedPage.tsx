import { useEffect, useState } from "react";

import { keyState, type KnownList, type ListedFile, type PersonKey, type Session } from "../api";
import { FileTable } from "../components/FileTable";
import { LargeFileDialog } from "../components/LargeFileDialog";
import { Modal } from "../components/Modal";
import { LoadProblem, NodeWarning } from "../components/PageProblems";
import { KeyBadge, PersonKeyPanel } from "../components/PersonKeyPanel";
import { SearchField } from "../components/SearchField";
import { nameMatches } from "../fileName";
import type { FilesState } from "../files";
import { isLarge } from "../format";
import { nodesUp, type HealthState } from "../nodes";

interface SharedPageProps {
  session: Session;
  state: FilesState;
  health: HealthState;
  onError: (error: unknown) => string;
}

export function SharedPage({ session, state, health, onError }: SharedPageProps) {
  const [search, setSearch] = useState("");
  const [known, setKnown] = useState<KnownList>();
  const [knownProblem, setKnownProblem] = useState<string>();
  const [large, setLarge] = useState<ListedFile>();
  const [sender, setSender] = useState<PersonKey>();
  const files = state.files?.filter((file) => file.sender.userId !== session.userId);
  const found = files?.filter(
    ({ opened }) => !search.trim() || (opened && nameMatches(opened.details.name, search)),
  );

  useEffect(() => {
    session.knownKeys.load().then(setKnown, (error: unknown) => {
      if (!session.closed.aborted) setKnownProblem(onError(error));
    });
  }, [session, onError]);

  return (
    <main id="main" className="page">
      <div className="page-title">
        <h1 tabIndex={-1}>Shared with me</h1>
        <div className="page-tools">
          <SearchField label="Search shared files" value={search} onChange={setSearch} />
        </div>
      </div>
      <NodeWarning health={health} files={files ?? []} />
      <LoadProblem text={state.listProblem} onRetry={() => void state.refresh()} />
      {knownProblem && (
        <p className="problem" role="alert">
          Your list of known keys could not be opened, so senders are not marked. {knownProblem}
        </p>
      )}
      <section aria-labelledby="list">
        <h2 id="list" className="visually-hidden">
          Files from other people
        </h2>
        {(files || !state.listProblem) && (
          <FileTable
            files={found}
            up={nodesUp(health)}
            downloads={state.downloads}
            problems={state.problems}
            senderNote={(file) =>
              known && (
                <button
                  type="button"
                  className="badge-button"
                  onClick={() => {
                    setSender(file.sender);
                  }}
                >
                  <KeyBadge state={keyState(known, file.sender)} />
                  <span className="visually-hidden">, look at the key of {file.sender.username}</span>
                </button>
              )
            }
            onDownload={(file) => {
              if (isLarge(file.size)) setLarge(file);
              else void state.download(file);
            }}
          />
        )}
        <p role="status" className={files && !found?.length ? "panel empty" : ""}>
          {files?.length === 0
            ? "Nobody has shared a file with you yet. Tell people your exact username."
            : found?.length === 0 && "No file has that name."}
        </p>
      </section>
      {large && (
        <LargeFileDialog
          action="Download"
          onCancel={() => {
            setLarge(undefined);
          }}
          onConfirm={() => {
            setLarge(undefined);
            void state.download(large);
          }}
        />
      )}
      {sender && known && (
        <Modal
          title="Is this the right person?"
          onClose={() => {
            setSender(undefined);
          }}
        >
          <PersonKeyPanel
            session={session}
            person={sender}
            known={known}
            onKnown={setKnown}
            onError={onError}
          />
          <div className="dialog-actions">
            <button
              type="button"
              className="button is-plain"
              onClick={() => {
                setSender(undefined);
              }}
            >
              Close
            </button>
          </div>
        </Modal>
      )}
    </main>
  );
}
