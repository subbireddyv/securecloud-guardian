import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { recover, type NewRecoveryCode, type Recovery } from "../api";
import { AuthCard } from "../components/AuthCard";
import { Link } from "../components/Link";
import { LoginNameField } from "../components/LoginNameField";
import { NewPasswordField, RULES_PROBLEM } from "../components/NewPasswordField";
import { Problem } from "../components/Problem";
import { RecoveryCodeSteps } from "../components/RecoveryCodeSteps";
import { describeError } from "../messages";
import { isGoodPassword } from "../passwordRule";

export function RecoverPage({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [accepted, setAccepted] = useState<Recovery>();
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
      setAccepted(await recover(name, code));
      setCode("");
    });
  };

  const sendPassword = (event: SyntheticEvent) => {
    event.preventDefault();
    if (!accepted) return;
    if (!isGoodPassword(password, accepted.username)) {
      setProblem(RULES_PROBLEM);
      passwordInput.current?.focus();
      return;
    }
    void attempt(async () => {
      const result = await accepted.setPassword(password);
      setPassword("");
      setRecovery(result);
    });
  };

  if (recovery && accepted) {
    return (
      <AuthCard busy={false}>
        <RecoveryCodeSteps
          title="Save your new recovery code"
          username={accepted.username}
          recovery={recovery}
          note="Your old password and your old code work until you press I saved it."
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
            username={accepted.username}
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
        This is only for a forgotten password. If you know your password, log in without the code.
        Without the code, nobody can replace a forgotten password.
      </p>
      <form onSubmit={sendCode}>
        <LoginNameField value={name} onChange={setName} />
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
