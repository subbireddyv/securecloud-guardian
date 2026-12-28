import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { ApiError, isSignUpOpen, signUp, type NewRecoveryCode } from "../api";
import { AuthCard } from "../components/AuthCard";
import { Link } from "../components/Link";
import { NewPasswordField, RULES_PROBLEM } from "../components/NewPasswordField";
import { Problem } from "../components/Problem";
import { RecoveryCodeSteps } from "../components/RecoveryCodeSteps";
import { UsernameField } from "../components/UsernameField";
import { describeError } from "../messages";
import { isGoodPassword } from "../passwordRule";

const USERNAME = /^[a-z0-9._-]{3,32}$/;
const INVITE = /^[A-Za-z0-9_-]{43}$/;

export function SignUpPage({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState<boolean>();
  const [hasInvite, setHasInvite] = useState(false);
  const [invite, setInvite] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [recovery, setRecovery] = useState<NewRecoveryCode>();
  const passwordInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    isSignUpOpen().then(setOpen, (error: unknown) => {
      setProblem(describeError(error));
    });
  }, []);

  const name = username.trim().toLowerCase();
  const withInvite = hasInvite || open === false;

  const findProblem = () => {
    if (withInvite && !INVITE.test(invite.trim())) return "This is not a complete invite code.";
    if (!USERNAME.test(name)) return "This username is not allowed. See the note under the field.";
    if (!isGoodPassword(password, username)) {
      passwordInput.current?.focus();
      return RULES_PROBLEM;
    }
    return undefined;
  };

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const found = findProblem();
    setProblem(found);
    if (found) return;
    setBusy(true);
    try {
      setRecovery(await signUp(withInvite ? invite.trim() : undefined, name, password));
      setPassword("");
    } catch (error) {
      // An admin may have closed the sign-up while this page was open.
      if (error instanceof ApiError && error.code === "invite_needed") setOpen(false);
      setProblem(describeError(error));
    }
    setBusy(false);
  };

  if (recovery) {
    return (
      <AuthCard busy={false}>
        <RecoveryCodeSteps
          username={name}
          recovery={recovery}
          finishLabel="Create the account"
          onDone={onDone}
        />
      </AuthCard>
    );
  }
  return (
    <AuthCard busy={busy}>
      <h1 tabIndex={-1}>Create an account</h1>
      <p className="quiet">
        {open === false
          ? "Sign-up is by invite only. An admin can give you a code."
          : "Your browser makes your keys. The server never sees your password."}
      </p>
      <form onSubmit={(event) => void submit(event)}>
        {withInvite && (
          <div className="field">
            <label htmlFor="invite">Invite code</label>
            <input
              id="invite"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck="false"
              required
              value={invite}
              onChange={(event) => {
                setInvite(event.target.value);
              }}
            />
          </div>
        )}
        <UsernameField value={username} describedBy="username-note" onChange={setUsername}>
          <p id="username-note" className="quiet field-note">
            3 to 32 characters: letters a to z, numbers, dot, dash and underscore. It cannot be
            changed later. Others can find you by it.
          </p>
        </UsernameField>
        <NewPasswordField
          label="Password"
          value={password}
          username={username}
          inputRef={passwordInput}
          onChange={setPassword}
        />
        <Problem text={problem} />
        <button type="submit" className="button" disabled={busy || open === undefined}>
          {busy ? "Making your keys..." : "Continue"}
        </button>
        {open && (
          <button
            type="button"
            className="button is-plain"
            onClick={() => {
              setHasInvite(!hasInvite);
            }}
          >
            {hasInvite ? "Continue without an invite code" : "I have an invite code"}
          </button>
        )}
      </form>
      <p className="login-links">
        <Link href="/login">I already have an account</Link>
      </p>
    </AuthCard>
  );
}
