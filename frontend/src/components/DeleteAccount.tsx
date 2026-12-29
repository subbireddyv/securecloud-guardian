import { useRef, useState, type SyntheticEvent } from "react";

import { ApiError, deleteAccount, type Session } from "../api";
import { Modal } from "./Modal";
import { PasswordField } from "./PasswordField";
import { Problem } from "./Problem";

interface DeleteAccountProps {
  session: Session;
  onDeleted: () => void;
  onError: (error: unknown) => string;
}

function DeleteDialog({ session, onDeleted, onError, onClose }: DeleteAccountProps & { onClose: () => void }) {
  const [password, setPassword] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const passwordInput = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      await deleteAccount(session, password);
      onDeleted();
    } catch (error) {
      const isWrong = error instanceof ApiError && error.code === "login_failed";
      setProblem(isWrong ? "The password is wrong." : onError(error));
      setBusy(false);
      if (isWrong) passwordInput.current?.select();
    }
  };

  return (
    <Modal title="Delete your account?" onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <DeletedThings isUser={session.role === "user"} />
        <PasswordField
          label="Your password"
          value={password}
          autoComplete="current-password"
          inputRef={passwordInput}
          onChange={setPassword}
        />
        <label className="choice">
          <input
            type="checkbox"
            required
            checked={sure}
            onChange={(event) => {
              setSure(event.target.checked);
            }}
          />
          I understand that nobody can undo this.
        </label>
        <Problem text={problem} />
        <div className="dialog-actions">
          <button type="button" className="button is-plain" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button is-danger" disabled={busy || !sure}>
            {busy ? "Deleting..." : "Delete my account"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function DeletedThings({ isUser }: { isUser: boolean }) {
  return (
    <ul className="plain-list">
      <li>Your name, email, phone number, keys and logins are deleted.</li>
      {isUser && <li>All your files and their pieces on the nodes are deleted.</li>}
      {isUser && <li>People you shared with lose access. Copies they downloaded stay with them.</li>}
      <li>
        The user ID <strong>can never be used again</strong>, not even by you. So nobody can pretend
        to be you. The server keeps only a keyed hash of it, not the user ID.
      </li>
      <li>The audit log keeps old entries with a random number in place of your user ID.</li>
    </ul>
  );
}

export function DeleteAccount(props: DeleteAccountProps) {
  const [asked, setAsked] = useState(false);
  return (
    <>
      <p className="quiet">This deletes everything that belongs to your account, forever.</p>
      <button
        type="button"
        className="button is-danger"
        onClick={() => {
          setAsked(true);
        }}
      >
        Delete my account
      </button>
      {asked && (
        <DeleteDialog
          {...props}
          onClose={() => {
            setAsked(false);
          }}
        />
      )}
    </>
  );
}
