import { useRef, useState, type SyntheticEvent } from "react";

import { ApiError, changeContact } from "../api";
import { cleanEmail, cleanPhone, PROBLEMS } from "../personalDetails";
import { ChangeResult } from "./ChangeResult";
import { MARKED_FIELDS } from "./FieldProblem";
import type { DetailsFormProps } from "./NameForm";
import { PasswordField } from "./PasswordField";
import { TextField } from "./TextField";

const FIELD_OF_CODE: Record<string, "email" | "phone"> = {
  email_taken: "email",
  phone_taken: "phone",
};

/** Both are names to log in with, so a change needs the password. */
export function ContactForm({ session, account, onSaved, onError }: DetailsFormProps) {
  const [email, setEmail] = useState(account.email ?? "");
  const [phone, setPhone] = useState(account.phone ?? "");
  const [password, setPassword] = useState("");
  const [problems, setProblems] = useState<{ email?: string; phone?: string }>({});
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setDone("");
    const [newEmail, newPhone] = [cleanEmail(email), cleanPhone(phone)];
    // A field that was empty before can stay empty.
    const wrongEmail = !newEmail && (email.trim() !== "" || account.email !== null);
    const wrongPhone = !newPhone && (phone.trim() !== "" || account.phone !== null);
    setProblems({
      ...(wrongEmail && { email: PROBLEMS.email }),
      ...(wrongPhone && { phone: PROBLEMS.phone }),
    });
    setProblem(wrongEmail || wrongPhone ? MARKED_FIELDS : undefined);
    if (wrongEmail || wrongPhone) return;
    const contact = {
      ...(newEmail && newEmail !== account.email && { email: newEmail }),
      ...(newPhone && newPhone !== account.phone && { phone: newPhone }),
    };
    if (Object.keys(contact).length === 0) {
      setProblem("Nothing has changed. Type a new email or phone number first.");
      return;
    }
    setBusy(true);
    try {
      await changeContact(session, password, contact);
      setPassword("");
      setDone("Your email and phone number are saved. You can log in with them.");
      onSaved();
    } catch (error) {
      const code = error instanceof ApiError ? error.code : "";
      const field = FIELD_OF_CODE[code];
      if (field) setProblems({ [field]: onError(error) });
      const isWrong = code === "login_failed";
      setProblem(field ? MARKED_FIELDS : isWrong ? "The password is wrong." : onError(error));
      if (isWrong) passwordInput.current?.select();
    }
    setBusy(false);
  };

  return (
    <form className="form" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        label="Email"
        inputMode="email"
        autoComplete="email"
        autoCapitalize="none"
        spellCheck="false"
        value={email}
        problem={problems.email}
        onChange={setEmail}
      />
      <TextField
        label="Phone number"
        type="tel"
        autoComplete="tel"
        value={phone}
        problem={problems.phone}
        note="With + and the country code."
        onChange={setPhone}
      />
      <PasswordField
        label="Your password, to save the change"
        value={password}
        autoComplete="current-password"
        inputRef={passwordInput}
        onChange={setPassword}
      />
      <ChangeResult problem={problem} done={done} />
      <button type="submit" className="button" disabled={busy}>
        {busy ? "Checking your password..." : "Save email and phone"}
      </button>
    </form>
  );
}
