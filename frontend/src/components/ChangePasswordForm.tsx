import { useRef, useState, type SyntheticEvent } from "react";

import { ApiError, changePassword, type Session } from "../api";
import { isGoodPassword } from "../passwordRule";
import { CheckIcon } from "./icons";
import { NewPasswordField, RULES_PROBLEM } from "./NewPasswordField";
import { PasswordField } from "./PasswordField";
import { Problem } from "./Problem";

interface ChangePasswordFormProps {
  session: Session;
  onError: (error: unknown) => string;
}

export function ChangePasswordForm({ session, onError }: ChangePasswordFormProps) {
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState(false);
  const currentInput = useRef<HTMLInputElement>(null);
  const newInput = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setDone(false);
    if (!isGoodPassword(password, session.username)) {
      setProblem(RULES_PROBLEM);
      newInput.current?.focus();
      return;
    }
    setBusy(true);
    setProblem(undefined);
    try {
      await changePassword(session, current, password);
      setCurrent("");
      setPassword("");
      setDone(true);
    } catch (error) {
      const isWrong = error instanceof ApiError && error.code === "login_failed";
      setProblem(isWrong ? "The current password is wrong." : onError(error));
      if (isWrong) currentInput.current?.select();
    }
    setBusy(false);
  };

  return (
    <form className="form" onSubmit={(event) => void submit(event)}>
      <PasswordField
        label="Current password"
        value={current}
        autoComplete="current-password"
        inputRef={currentInput}
        onChange={setCurrent}
      />
      <NewPasswordField
        label="New password"
        value={password}
        username={session.username}
        inputRef={newInput}
        onChange={setPassword}
      />
      <Problem text={problem} />
      <p role="status" className="done">
        {done && (
          <>
            <CheckIcon /> Your password is changed. Other places where you were logged in are logged
            out.
          </>
        )}
      </p>
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Protecting your keys..." : "Change the password"}
      </button>
    </form>
  );
}
