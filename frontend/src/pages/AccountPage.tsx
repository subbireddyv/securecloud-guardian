import { useEffect, useState } from "react";

import { fingerprintOf, type Account, type Session } from "../api";
import { ChangePasswordForm } from "../components/ChangePasswordForm";
import { Fingerprint } from "../components/Fingerprint";
import { LoadProblem } from "../components/PageProblems";
import { SpaceUsed } from "../components/SpaceUsed";
import { formatDate } from "../format";

interface AccountPageProps {
  session: Session;
  onError: (error: unknown) => string;
}

export function AccountPage({ session, onError }: AccountPageProps) {
  const [account, setAccount] = useState<Account>();
  const [fingerprint, setFingerprint] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [tries, setTries] = useState(0);
  const isUser = session.role === "user";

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
        onRetry={() => {
          setTries(tries + 1);
        }}
      />
      <div className="columns">
        <section className="panel text-panel" aria-labelledby="about">
          <h2 id="about">About you</h2>
          <dl className="facts">
            <div>
              <dt>Username</dt>
              <dd>{session.username}</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{isUser ? "User" : "Admin, without access to files"}</dd>
            </div>
            <div>
              <dt>Member since</dt>
              <dd>{account ? formatDate(account.createdAt) : "..."}</dd>
            </div>
          </dl>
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
      </div>
    </main>
  );
}
