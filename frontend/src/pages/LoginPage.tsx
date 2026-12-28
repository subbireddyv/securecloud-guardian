import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { logIn, type Session } from "../api";
import { AuthCard } from "../components/AuthCard";
import { CheckIcon } from "../components/icons";
import { Link } from "../components/Link";
import { PasswordField } from "../components/PasswordField";
import { Problem } from "../components/Problem";
import { UsernameField } from "../components/UsernameField";
import { describeError } from "../messages";

export interface Notice {
  text: string;
  /** False for news that the person did not ask for, such as an ended session. */
  isGood: boolean;
}

interface LoginPageProps {
  notice: Notice | undefined;
  onLogin: (session: Session) => void;
}

export function LoginPage({ notice, onLogin }: LoginPageProps) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [problem, setProblem] = useState<string>();
  const passwordInput = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setTried(true);
    setProblem(undefined);
    try {
      const session = await logIn(username, password);
      if (mounted.current) onLogin(session);
      else await session.logOut();
    } catch (error) {
      setProblem(describeError(error));
      setBusy(false);
      passwordInput.current?.select();
    }
  };

  const shownNotice = tried ? undefined : notice;
  return (
    <AuthCard busy={busy}>
      <h1 tabIndex={-1}>Log in to your files</h1>
      <p role="status" className="done">
        {shownNotice?.isGood && (
          <>
            <CheckIcon /> {shownNotice.text}
          </>
        )}
      </p>
      <p className="quiet">Your keys are unlocked in this browser and stay in its memory.</p>
      <form onSubmit={(event) => void submit(event)}>
        <UsernameField value={username} onChange={setUsername} />
        <PasswordField
          label="Password"
          value={password}
          autoComplete="current-password"
          inputRef={passwordInput}
          describedBy="password-note"
          onChange={setPassword}
        />
        <p id="password-note" className="quiet field-note">
          Your password is used only in this browser. It is never sent to the server.
        </p>
        <Problem text={problem ?? (shownNotice?.isGood === false ? shownNotice.text : undefined)} />
        <button type="submit" className="button" disabled={busy}>
          {busy ? "Unlocking your keys..." : "Log in"}
        </button>
      </form>
      <p className="login-links">
        <Link href="/signup">Create an account</Link>
        <Link href="/recover">Forgot your password?</Link>
      </p>
    </AuthCard>
  );
}
