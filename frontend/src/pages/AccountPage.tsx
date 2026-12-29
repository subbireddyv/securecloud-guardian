import { useEffect, useState } from "react";

import { fingerprintOf, type Account, type Session } from "../api";
import { ChangePasswordForm } from "../components/ChangePasswordForm";
import { ContactForm } from "../components/ContactForm";
import { DeleteAccount } from "../components/DeleteAccount";
import { Fingerprint } from "../components/Fingerprint";
import { NameForm } from "../components/NameForm";
import { LoadProblem } from "../components/PageProblems";
import { RecoveryCodeForm } from "../components/RecoveryCodeForm";
import { SpaceUsed } from "../components/SpaceUsed";
import { formatDate } from "../format";

interface AccountPageProps {
  session: Session;
  onDeleted: () => void;
  /** The other pages also show parts of the account. */
  onChanged?: () => void;
  onError: (error: unknown) => string;
}

const Detail = ({ name, value }: { name: string; value: string | null | undefined }) => (
  <div>
    <dt>{name}</dt>
    <dd>{value ?? <span className="quiet">Not added yet</span>}</dd>
  </div>
);

export function AccountPage({ session, onDeleted, onChanged, onError }: AccountPageProps) {
  const [account, setAccount] = useState<Account>();
  const [fingerprint, setFingerprint] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  const isUser = session.role === "user";
  const reload = () => {
    setTries((count) => count + 1);
    onChanged?.();
  };

  useEffect(() => {
    session.account().then(
      (current) => {
        setAccount(current);
        setProblem(undefined);
      },
      (error: unknown) => {
        if (!session.closed.aborted) setProblem(onError(error));
      },
    );
    void session.ownKey().then(fingerprintOf).then(setFingerprint);
  }, [session, onError, tries]);

  return (
    <main id="main" className="page">
      <h1 tabIndex={-1}>Account</h1>
      <LoadProblem
        text={problem}
        onRetry={reload}
      />
      <div className="columns">
        <section className="panel text-panel" aria-labelledby="about">
          <h2 id="about">About you</h2>
          <dl className="facts">
            <Detail name="User ID" value={session.username} />
            {account && (
              <>
                <Detail
                  name="Name"
                  value={account.firstName && `${account.firstName} ${account.lastName ?? ""}`}
                />
                <Detail name="Email" value={account.email} />
                <Detail name="Phone number" value={account.phone} />
              </>
            )}
            <div>
              <dt>Role</dt>
              <dd>{isUser ? "User" : "Admin, without access to files"}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{account ? formatDate(account.createdAt) : "..."}</dd>
            </div>
          </dl>
          <p className="quiet">
            You, the admins and the person who runs the server can read these details. Other users
            see only your user ID.
          </p>
          {isUser && account && (
            <>
              <h3>Space</h3>
              <SpaceUsed used={account.usedBytes} limit={account.limitBytes} />
            </>
          )}
        </section>
        {isUser && (
          <section className="panel text-panel" aria-labelledby="fingerprint">
            <h2 id="fingerprint">Your fingerprint</h2>
            <p>
              Before somebody shares a file with you, read this to them by phone or in person. It
              should be the same as on their screen.
            </p>
            {fingerprint && <Fingerprint value={fingerprint} />}
            <p className="quiet">It is made from your own key in this browser. It is not secret.</p>
          </section>
        )}
        <section className="panel text-panel" aria-labelledby="password-title">
          <h2 id="password-title">Change the password</h2>
          <p className="quiet">Your recovery code stays the same.</p>
          <ChangePasswordForm session={session} onError={onError} />
        </section>
        {account && (
          <section className="panel text-panel" aria-labelledby="recovery-title">
            <h2 id="recovery-title">Recovery code</h2>
            <RecoveryCodeForm {...{ session, account, onError }} onSaved={reload} />
          </section>
        )}
        {account && (
          <section className="panel text-panel" aria-labelledby="name-title">
            <h2 id="name-title">Your name</h2>
            <NameForm {...{ session, account, onError }} onSaved={reload} />
          </section>
        )}
        {account && (
          <section className="panel text-panel" aria-labelledby="contact-title">
            <h2 id="contact-title">Email and phone</h2>
            <p className="quiet">
              You can log in with both. The app sends no messages, so it does not check that they are
              yours.
            </p>
            <ContactForm {...{ session, account, onError }} onSaved={reload} />
          </section>
        )}
        <section className="panel text-panel" aria-labelledby="delete-title">
          <h2 id="delete-title">Delete the account</h2>
          <DeleteAccount {...{ session, onDeleted, onError }} />
        </section>
      </div>
    </main>
  );
}
