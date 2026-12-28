import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { ApiError, keyState, type KnownList, type ListedFile, type PersonKey, type Session, type Share } from "../api";
import { FileName } from "./FileName";
import { Modal } from "./Modal";
import { PersonKeyPanel } from "./PersonKeyPanel";
import { Problem } from "./Problem";

interface ShareDialogProps {
  session: Session;
  file: ListedFile;
  onError: (error: unknown) => string;
  onChanged: () => void;
  onClose: () => void;
}

export function ShareDialog({ session, file, onError, onChanged, onClose }: ShareDialogProps) {
  const [shares, setShares] = useState<Share[]>();
  const [known, setKnown] = useState<KnownList>();
  const [name, setName] = useState("");
  const [person, setPerson] = useState<PersonKey>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState("");
  const nameField = useRef<HTMLInputElement>(null);

  useEffect(() => {
    Promise.all([session.listShares(file.id), session.knownKeys.load()]).then(
      ([list, keys]) => {
        setShares(list);
        setKnown(keys);
      },
      (error: unknown) => {
        setProblem(onError(error));
      },
    );
  }, [session, file.id, onError]);

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    setDone("");
    try {
      await action();
    } catch (error) {
      setProblem(onError(error));
    } finally {
      setBusy(false);
    }
  };

  const find = (event: SyntheticEvent) => {
    event.preventDefault();
    const username = name.trim().toLowerCase();
    setPerson(undefined);
    void attempt(async () => {
      if (username === session.username) {
        setProblem("This is your own username.");
        return;
      }
      try {
        const found = await session.findPerson(username);
        // A tab may have changed the list since this window was opened.
        setKnown(await session.knownKeys.load());
        setPerson(found);
      } catch (error) {
        const unknown = error instanceof ApiError && [404, 422].includes(error.status);
        if (!unknown) throw error;
        setProblem("Nobody has exactly this username. Check the spelling.");
      }
    });
  };

  const share = (receiver: PersonKey) =>
    attempt(async () => {
      try {
        await session.share(file, receiver);
      } finally {
        setKnown(await session.knownKeys.load());
      }
      setShares(await session.listShares(file.id));
      setDone(`Shared with ${receiver.username}.`);
      setPerson(undefined);
      setName("");
      nameField.current?.focus();
      onChanged();
    });

  const removeShare = (receiver: Share) =>
    attempt(async () => {
      await session.removeShare(file.id, receiver.userId);
      setShares(await session.listShares(file.id));
      setDone(`${receiver.username} can no longer download this file.`);
      nameField.current?.focus();
      onChanged();
    });

  const changed = person && known && keyState(known, person) === "changed";
  const already = person && shares?.some(({ userId }) => userId === person.userId);
  return (
    <Modal
      wide
      title={
        <>
          Share <FileName name={file.opened?.details.name ?? "file"} />
        </>
      }
      onClose={onClose}
    >
      <h3>Who has access</h3>
      <ul className="people" aria-label="Who has access">
        <li>
          <span>{session.username}</span> <span className="quiet">You, the owner</span>
        </li>
        {shares?.map((receiver) => (
          <li key={receiver.userId}>
            <span>{receiver.username}</span>
            <span className="quiet">Can download</span>
            <button
              type="button"
              className="button is-plain is-small"
              disabled={busy}
              onClick={() => void removeShare(receiver)}
            >
              Remove<span className="visually-hidden"> {receiver.username}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="quiet">
        Removing somebody stops new downloads. It cannot take back a copy that they already saved.
      </p>

      <h3>Add a person</h3>
      <form className="find-person" onSubmit={find}>
        <label htmlFor="find-person">Exact username</label>
        <div className="button-row">
          <input
            ref={nameField}
            id="find-person"
            className="text-field"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck="false"
            required
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setPerson(undefined);
            }}
          />
          <button type="submit" className="button is-soft" disabled={busy || !known}>
            Find
          </button>
        </div>
      </form>
      {person && known && (
        <PersonKeyPanel
          key={person.publicKey}
          session={session}
          person={person}
          known={known}
          onKnown={setKnown}
          onError={onError}
        />
      )}
      <Problem text={problem} />
      <p role="status" className="done">
        {done}
      </p>
      <div className="dialog-actions">
        <button type="button" className="button is-plain" onClick={onClose}>
          Close
        </button>
        {person && (
          <button
            type="button"
            className="button"
            disabled={busy || changed || already}
            onClick={() => void share(person)}
          >
            {already ? "Already shared" : changed ? "Sharing is stopped" : `Share with ${person.username}`}
          </button>
        )}
      </div>
    </Modal>
  );
}
