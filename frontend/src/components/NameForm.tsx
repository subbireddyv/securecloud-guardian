import { useState, type SyntheticEvent } from "react";

import type { Account, Session } from "../api";
import { cleanPersonName, PROBLEMS } from "../personalDetails";
import { ChangeResult } from "./ChangeResult";
import { MARKED_FIELDS } from "./FieldProblem";
import { TextField } from "./TextField";

export interface DetailsFormProps {
  session: Session;
  account: Account;
  onSaved: () => void;
  onError: (error: unknown) => string;
}

export function NameForm({ session, account, onSaved, onError }: DetailsFormProps) {
  const [firstName, setFirstName] = useState(account.firstName ?? "");
  const [lastName, setLastName] = useState(account.lastName ?? "");
  const [problems, setProblems] = useState<{ firstName?: string; lastName?: string }>({});
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    const [first, last] = [cleanPersonName(firstName), cleanPersonName(lastName)];
    setDone("");
    setProblems({
      ...(!first && { firstName: PROBLEMS.firstName }),
      ...(!last && { lastName: PROBLEMS.lastName }),
    });
    setProblem(first && last ? undefined : MARKED_FIELDS);
    if (!first || !last) return;
    setBusy(true);
    try {
      await session.changeName(first, last);
      setDone("Your name is saved.");
      onSaved();
    } catch (error) {
      setProblem(onError(error));
    }
    setBusy(false);
  };

  return (
    <form className="form" noValidate onSubmit={(event) => void submit(event)}>
      <TextField
        label="First name"
        autoComplete="given-name"
        value={firstName}
        problem={problems.firstName}
        onChange={setFirstName}
      />
      <TextField
        label="Last name"
        autoComplete="family-name"
        value={lastName}
        problem={problems.lastName}
        onChange={setLastName}
      />
      <ChangeResult problem={problem} done={done} />
      <button type="submit" className="button" disabled={busy}>
        Save the name
      </button>
    </form>
  );
}
