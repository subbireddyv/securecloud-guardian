import { useState } from "react";

import type { Account, Session } from "../api";
import { Link } from "./Link";

/** Each login is a new session, so a closed reminder comes back with the next one. */
const closedIn = new WeakSet<Session>();

export function RecoveryReminder({ session, account }: { session: Session; account: Account | undefined }) {
  const [closed, setClosed] = useState(closedIn.has(session));
  if (closed || !account || account.recoveryCodeSaved) return null;
  return (
    <section className="panel reminder" aria-label="Reminder">
      <p>
        You have no recovery code yet. It helps if you ever forget your password.{" "}
        <Link href="/account">Create one on the Account page</Link>
      </p>
      <button
        type="button"
        className="button is-plain is-small"
        onClick={() => {
          closedIn.add(session);
          setClosed(true);
          document.querySelector<HTMLElement>("#main h1")?.focus();
        }}
      >
        Not now
      </button>
    </section>
  );
}
