import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { recover, type NewRecoveryCode } from "../api";
import { AuthCard } from "../components/AuthCard";
import { Link } from "../components/Link";
import { NewPasswordField, RULES_PROBLEM } from "../components/NewPasswordField";
import { Problem } from "../components/Problem";
import { RecoveryCodeSteps } from "../components/RecoveryCodeSteps";
import { UsernameField } from "../components/UsernameField";
import { describeError } from "../messages";
import { isGoodPassword } from "../passwordRule";

type SetPassword = (newPassword: string) => Promise<NewRecoveryCode>;

export function RecoverPage({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState<{ setPassword: SetPassword }>();
  const [recovery, setRecovery] = useState<NewRecoveryCode>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (accepted) title.current?.focus();
  }, [accepted]);

  const attempt = async (action: () => Promise<void>) => {
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
    } catch (error) {
      setProblem(describeError(error));
    }
    setBusy(false);
  };

  const sendCode = (event: SyntheticEvent) => {
    event.preventDefault();
    void attempt(async () => {
      const setNewPassword = await recover(username.trim().toLowerCase(), code);
      setAccepted({ setPassword: setNewPassword });
      setCode("");
    });
  };

  const sendPassword = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!isGoodPassword(password, username)) {
      setProblem(RULES_PROBLEM);
      passwordInput.current?.focus();
      return;
    }
    void attempt(async () => {
      const result = await accepted?.setPassword(password);
      setPassword("");
      setRecovery(result);
    });
  };

  if (recovery) {
    return (
      <AuthCard busy={false}>
        <RecoveryCodeSteps
          username={username.trim().toLowerCase()}
          recovery={recovery}
          finishLabel="Save the new password"
          onDone={onDone}
        />
      </AuthCard>
    );
  }
  if (accepted) {
    return (
      <AuthCard busy={busy}>
        <h1 ref={title} tabIndex={-1}>
          Choose a new password
        </h1>
        <p className="quiet">
          Your code is right. You will also get a new recovery code, and the old one stops working.
        </p>
        <form onSubmit={sendPassword}>
          <NewPasswordField
            label="New password"
            value={password}
            username={username}
            inputRef={passwordInput}
            onChange={setPassword}
          />
          <Problem text={problem} />
          <button type="submit" className="button" disabled={busy}>
            {busy ? "Protecting your keys..." : "Continue"}
          </button>
        </form>
        <p className="login-links">
          <button
            type="button"
            className="link-button"
            onClick={() => {
              setAccepted(undefined);
              setProblem(undefined);
            }}
          >
            Start again
          </button>
        </p>
      </AuthCard>
    );
  }
  return (
    <AuthCard busy={busy}>
      <h1 tabIndex={-1}>Recover your account</h1>
      <p className="quiet">
        Your recovery code opens your files again. Without it, nobody can replace a forgotten
        password.
      </p>
      <form onSubmit={sendCode}>
        <UsernameField value={username} onChange={setUsername} />
        <div className="field">
          <label htmlFor="code">Recovery code</label>
          <textarea
            id="code"
            rows={3}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck="false"
            required
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
            }}
          />
        </div>
        <Problem text={problem} />
        <button type="submit" className="button" disabled={busy}>
          {busy ? "Checking..." : "Continue"}
        </button>
      </form>
      <p className="login-links">
        <Link href="/login">Back to the login</Link>
      </p>
    </AuthCard>
  );
}
