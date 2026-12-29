import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import { ApiError, isSignUpOpen, signUp, type NewSignUp } from "../api";
import { AuthCard } from "../components/AuthCard";
import { MARKED_FIELDS } from "../components/FieldProblem";
import { Link } from "../components/Link";
import { NewPasswordField, RULES_PROBLEM } from "../components/NewPasswordField";
import { PasswordField } from "../components/PasswordField";
import { Problem } from "../components/Problem";
import { RecoveryCodeSteps } from "../components/RecoveryCodeSteps";
import { TextField } from "../components/TextField";
import { describeError } from "../messages";
import { isGoodPassword } from "../passwordRule";
import {
  cleanEmail,
  cleanPersonName,
  cleanPhone,
  cleanUsername,
  PROBLEMS,
} from "../personalDetails";

const INVITE = /^[A-Za-z0-9_-]{43}$/;

const EMPTY = {
  invite: "",
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  username: "",
  password: "",
  repeated: "",
};

type Values = typeof EMPTY;
type Problems = Partial<Record<keyof Values, string>>;

/** A refusal of the server that belongs to one field. */
const FIELD_OF_CODE: Record<string, keyof Values> = {
  username_taken: "username",
  email_taken: "email",
  phone_taken: "phone",
  invite_not_valid: "invite",
};

function findProblems(values: Values, withInvite: boolean): Problems {
  const { invite, firstName, lastName, phone, email, username, password, repeated } = values;
  // Only an admin can leave these out. The server knows if the invite is for an admin.
  const mayBeEmpty = (text: string) => withInvite && text.trim() === "";
  return {
    ...(withInvite && !INVITE.test(invite.trim()) && { invite: "This is not a complete invite code." }),
    ...(!cleanPersonName(firstName) && { firstName: PROBLEMS.firstName }),
    ...(!cleanPersonName(lastName) && { lastName: PROBLEMS.lastName }),
    ...(!cleanPhone(phone) && !mayBeEmpty(phone) && { phone: PROBLEMS.phone }),
    ...(!cleanEmail(email) && !mayBeEmpty(email) && { email: PROBLEMS.email }),
    ...(!cleanUsername(username) && { username: PROBLEMS.username }),
    ...(!isGoodPassword(password, username) && { password: RULES_PROBLEM }),
    ...(repeated !== password && { repeated: PROBLEMS.repeated }),
  };
}

export function SignUpPage({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState<boolean>();
  const [hasInvite, setHasInvite] = useState(false);
  const [values, setValues] = useState(EMPTY);
  const [problems, setProblems] = useState<Problems>({});
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [recovery, setRecovery] = useState<NewSignUp>();
  const form = useRef<HTMLFormElement>(null);
  const withInvite = hasInvite || open === false;

  useEffect(() => {
    isSignUpOpen().then(setOpen, (error: unknown) => {
      setProblem(describeError(error));
    });
  }, []);

  useEffect(() => {
    form.current?.querySelector<HTMLElement>("[aria-invalid]")?.focus();
  }, [problems]);

  const field = (name: keyof Values) => ({
    value: values[name],
    problem: problems[name],
    onChange: (value: string) => {
      setValues((all) => ({ ...all, [name]: value }));
    },
  });

  const showError = (error: unknown, note = "") => {
    // An admin may have closed the sign-up while this page was open.
    if (error instanceof ApiError && error.code === "invite_needed") setOpen(false);
    const name = error instanceof ApiError ? FIELD_OF_CODE[error.code] : undefined;
    if (name) setProblems({ [name]: describeError(error) });
    setProblem((name ? MARKED_FIELDS : describeError(error)) + note);
  };

  /** The server did not make the account. Another try with the same keys cannot work either. */
  const backToForm = (error: unknown) => {
    const canTryAgain =
      !(error instanceof ApiError) || error.status >= 500 || error.code === "too_many_requests";
    if (canTryAgain || error.code === "activation_failed") return false;
    setRecovery(undefined);
    showError(error, " No account was made, so the recovery code that you saw does not work.");
    return true;
  };

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const found = findProblems(values, withInvite);
    setProblems(found);
    const isWrong = Object.keys(found).length > 0;
    setProblem(isWrong ? MARKED_FIELDS : undefined);
    if (isWrong) return;
    setBusy(true);
    try {
      const created = await signUp({
        inviteToken: withInvite ? values.invite.trim() : undefined,
        username: cleanUsername(values.username) ?? "",
        firstName: cleanPersonName(values.firstName) ?? "",
        lastName: cleanPersonName(values.lastName) ?? "",
        email: cleanEmail(values.email),
        phone: cleanPhone(values.phone),
        password: values.password,
      });
      setRecovery(created);
      setValues((all) => ({ ...all, password: "", repeated: "" }));
    } catch (error) {
      showError(error);
    }
    setBusy(false);
  };

  if (recovery) {
    return (
      <AuthCard busy={false}>
        <RecoveryCodeSteps
          title="Save your recovery code"
          username={cleanUsername(values.username) ?? ""}
          recovery={recovery}
          onDone={onDone}
          onSkip={recovery.skip}
          onRefused={backToForm}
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
      <form ref={form} noValidate onSubmit={(event) => void submit(event)}>
        {withInvite && (
          <TextField
            {...field("invite")}
            label="Invite code"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck="false"
          />
        )}
        <div className="field-pair">
          <TextField {...field("firstName")} label="First name" autoComplete="given-name" />
          <TextField {...field("lastName")} label="Last name" autoComplete="family-name" />
        </div>
        <TextField
          {...field("phone")}
          label="Phone number"
          type="tel"
          autoComplete="tel"
          required={!withInvite}
          note="With + and the country code."
        />
        <TextField
          {...field("email")}
          label="Email"
          // Not the type "email", which would change some addresses before they are checked.
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck="false"
          required={!withInvite}
        />
        <p className="quiet field-note">
          You can also log in with your phone number or email. The app sends no messages, so it does
          not check that they are yours. You and an admin can see them, other users cannot.
          {withInvite && " For an admin account, both can stay empty."}
        </p>
        <TextField
          {...field("username")}
          label="User ID"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck="false"
          note="3 to 32 characters: letters a to z, numbers, dot, dash and underscore. It cannot be changed later. Others can find you by it."
        />
        <NewPasswordField {...field("password")} label="Password" username={values.username} />
        <PasswordField {...field("repeated")} label="Re-enter password" autoComplete="new-password" />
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
