import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { logIn, type Session } from "../api";
import { SplitFile } from "../components/SplitFile";
import { WarningIcon } from "../components/icons";
import { describeError } from "../messages";
import type { PieceState } from "../nodes";

const PIECES: PieceState[] = ["ready", "ready", "ready", "ready", "ready"];

interface LoginPageProps {
  notice: string | undefined;
  onLogin: (session: Session) => void;
}

export function LoginPage({ notice, onLogin }: LoginPageProps) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(notice);
  const [showPassword, setShowPassword] = useState(false);
  const password = useRef<HTMLInputElement>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const submit = async (event: SyntheticEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => {
      const value = form.get(name);
      return typeof value === "string" ? value : "";
    };
    setBusy(true);
    setProblem(undefined);
    try {
      const session = await logIn(text("username"), text("password"));
      if (mounted.current) onLogin(session);
    } catch (error) {
      setProblem(describeError(error));
      setBusy(false);
      password.current?.select();
    }
  };

  return (
    <main id="main" className="band login">
      <div className="login-form">
        <h1 tabIndex={-1}>Log in to your files</h1>
        <form onSubmit={(event) => void submit(event)}>
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck="false"
            required
          />
          <label htmlFor="password">Password</label>
          <div className="password-field">
            <input
              ref={password}
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              aria-describedby="password-note"
            />
            <button
              type="button"
              aria-pressed={showPassword}
              onClick={() => {
                setShowPassword(!showPassword);
              }}
            >
              Show<span className="visually-hidden"> password</span>
            </button>
          </div>
          <p id="password-note" className="quiet">
            Your password is used only in this browser. It is never sent to the server.
          </p>
          <div role="alert">
            {problem && (
              <p className="problem">
                <WarningIcon /> {problem}
              </p>
            )}
          </div>
          <button type="submit" className="button" disabled={busy}>
            {busy ? "Unlocking your keys..." : "Log in"}
          </button>
        </form>
      </div>
      <SplitFile className={`login-picture ${busy ? "is-busy" : ""}`} pieces={PIECES} spread={!busy} />
    </main>
  );
}
