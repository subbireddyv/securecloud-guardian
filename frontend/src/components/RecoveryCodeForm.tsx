import { useRef, useState, type SyntheticEvent } from "react";

import { ApiError, createRecoveryCode, type NewRecoveryCode } from "../api";
import { CheckIcon } from "./icons";
import { Modal } from "./Modal";
import type { DetailsFormProps } from "./NameForm";
import { PasswordField } from "./PasswordField";
import { Problem } from "./Problem";
import { RecoveryCodeSteps, SKIP_WARNING } from "./RecoveryCodeSteps";
import { StateLabel } from "./StateLabel";

type NewCodeDialogProps = Omit<DetailsFormProps, "onSaved"> & { onClose: () => void; onDone: () => void };

function NewCodeDialog({ session, account, onError, onClose, onDone }: NewCodeDialogProps) {
  const [password, setPassword] = useState("");
  const [recovery, setRecovery] = useState<NewRecoveryCode>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const passwordInput = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      setRecovery(await createRecoveryCode(session, password));
      setPassword("");
    } catch (error) {
      const isWrong = error instanceof ApiError && error.code === "login_failed";
      setProblem(isWrong ? "The password is wrong." : onError(error));
      if (isWrong) passwordInput.current?.select();
    }
    setBusy(false);
  };

  const cancel = (
    <button type="button" className="button is-plain" onClick={onClose}>
      Cancel
    </button>
  );
  if (recovery) {
    return (
      <Modal title="Save your new recovery code" onClose={onClose}>
        <RecoveryCodeSteps
          username={session.username}
          recovery={recovery}
          note={
            account.recoveryCodeSaved
              ? "Your old code works until you press I saved it. Then only the new one works."
              : "Nothing changes until you press I saved it."
          }
          onDone={onDone}
        >
          {cancel}
        </RecoveryCodeSteps>
      </Modal>
    );
  }
  return (
    <Modal title="Create a new recovery code?" onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <p>Your password, your files and the people you share with stay the same.</p>
        <PasswordField
          label="Current password"
          value={password}
          autoComplete="current-password"
          inputRef={passwordInput}
          onChange={setPassword}
        />
        <Problem text={problem} />
        <div className="dialog-actions">
          {cancel}
          <button type="submit" className="button" disabled={busy}>
            {busy ? "Making the code..." : "Continue"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function RecoveryCodeForm({ session, account, onSaved, onError }: DetailsFormProps) {
  const [asked, setAsked] = useState(false);
  const [done, setDone] = useState(false);
  const close = () => {
    setAsked(false);
  };
  return (
    <>
      <p>
        {account.recoveryCodeSaved ? (
          <StateLabel look="good" text="You saved your code" />
        ) : (
          <StateLabel look="warning" text="You skipped it" />
        )}
      </p>
      {!account.recoveryCodeSaved && <p>{SKIP_WARNING}</p>}
      <p className="quiet">
        The code is only for a forgotten password. You do not need it to log in. If you lost it, or
        somebody else saw it, create a new one.
      </p>
      <p role="status" className="done">
        {done && (
          <>
            <CheckIcon /> Your new recovery code is saved. Older codes no longer work.
          </>
        )}
      </p>
      <button
        type="button"
        className="button"
        onClick={() => {
          setDone(false);
          setAsked(true);
        }}
      >
        Create a new code
      </button>
      {asked && (
        <NewCodeDialog
          {...{ session, account, onError }}
          onClose={close}
          onDone={() => {
            close();
            setDone(true);
            onSaved();
          }}
        />
      )}
    </>
  );
}
