import { useState } from "react";

import { useAdminData, type AdminPageProps } from "../adminData";
import type { ActivityWarning, Session } from "../api";
import { ChangeResult } from "../components/ChangeResult";
import { HowWellItWorks } from "../components/HowWellItWorks";
import { WarningIcon } from "../components/icons";
import { LoadProblem } from "../components/PageProblems";
import { ReviewDialog } from "../components/ReviewDialog";
import { StateLabel } from "../components/StateLabel";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "../components/Table";
import { formatDate } from "../format";

const FOUND_BY = { rule: "Rule", model: "Model", both: "Both" };

const load = (session: Session) => session.admin.listWarnings();

function ClosedWarnings({ warnings }: { warnings: ActivityWarning[] }) {
  if (warnings.length === 0) return null;
  return (
    <section aria-labelledby="closed-warnings">
      <h2 id="closed-warnings">Closed warnings</h2>
      <Table className="warning-table" aria-labelledby="closed-warnings">
        <TableHeader columns={["User", "Score", "Found by", "Time", "Reason", "Closed"]} />
        <TableBody>
          {warnings.map((warning) => (
            <TableRow key={warning.id}>
              <TableRowHeader>{warning.username}</TableRowHeader>
              <TableCell label="Score">{warning.score}</TableCell>
              <TableCell label="Found by">{FOUND_BY[warning.foundBy]}</TableCell>
              <TableCell label="Time">{formatDate(warning.windowEnd)}</TableCell>
              <TableCell label="Reason">{warning.reason}</TableCell>
              <TableCell label="Closed">
                <StateLabel look="good" text={warning.state === "fine" ? "Looks fine" : "Handled"} />
                {warning.closedBy && <small className="quiet">by {warning.closedBy}</small>}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}

export function WarningsPage(props: AdminPageProps) {
  const { session } = props;
  const { data, loadProblem, problem, done, busy, refresh, change } = useAdminData(props, load);
  const [reviewed, setReviewed] = useState<ActivityWarning>();

  const close = (warning: ActivityWarning, state: "fine" | "handled") => {
    setReviewed(undefined);
    void change(
      () => session.admin.closeWarning(warning, state),
      state === "fine"
        ? `The warning about ${warning.username} is closed as fine.`
        : `The warning about ${warning.username} is closed as handled.`,
    );
  };

  return (
    <main id="main" className="page">
      <div className="page-title">
        <h1 tabIndex={-1}>Activity warnings</h1>
        <button type="button" className="button is-plain" onClick={() => void refresh()}>
          Load the newest
        </button>
      </div>
      <p className="quiet page-note">
        Simple fixed rules look for a lot of activity in a short time, such as many downloads in 10
        minutes. A machine learning model compares it with the user&apos;s own past and only says if it
        agrees. Nobody is blocked or disabled. A warning can have a harmless reason, so you decide.
      </p>
      <LoadProblem text={loadProblem} onRetry={() => void refresh()} />
      {data && !data.running && (
        <section className="warning" aria-labelledby="not-running">
          <WarningIcon />
          <div>
            <h2 id="not-running">The activity check is not running</h2>
            <p>
              {data.checkedAt
                ? `The last check was on ${formatDate(data.checkedAt)}.`
                : "It has not finished a check yet."}{" "}
              Everything else works as usual, but there are no new warnings.
            </p>
          </div>
        </section>
      )}
      <ChangeResult problem={problem} done={done} />
      {data && data.open.length > 0 && (
        <Table className="warning-table" aria-label="Open warnings">
          <TableHeader columns={["User", "Score", "Found by", "Time", "Reason", "Actions"]} />
          <TableBody>
            {data.open.map((warning) => (
              <TableRow key={warning.id}>
                <TableRowHeader>{warning.username}</TableRowHeader>
                <TableCell label="Score">
                  <strong className="score">{warning.score}</strong>
                </TableCell>
                <TableCell label="Found by">{FOUND_BY[warning.foundBy]}</TableCell>
                <TableCell label="Time">{formatDate(warning.windowEnd)}</TableCell>
                <TableCell label="Reason">{warning.reason}</TableCell>
                <TableCell className="row-actions">
                  <div>
                    <button
                      type="button"
                      className="button is-plain"
                      disabled={busy}
                      onClick={() => {
                        close(warning, "fine");
                      }}
                    >
                      Looks fine
                      <span className="visually-hidden">, warning about {warning.username}</span>
                    </button>
                    <button
                      type="button"
                      className="button is-soft"
                      disabled={busy}
                      onClick={() => {
                        setReviewed(warning);
                      }}
                    >
                      Review user<span className="visually-hidden"> {warning.username}</span>
                    </button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <p role="status" className={data?.open.length === 0 ? "panel empty" : ""}>
        {data?.open.length === 0 && "No open warnings."}
      </p>
      <p className="quiet page-note">
        The score goes from 0 to 100. Warnings start at 48, and twice the limit of a rule gives 74. It is{" "}
        <strong>not a probability</strong>: 80 does not mean an attack is 80% likely. &quot;Rule&quot; means
        that only a rule found it. &quot;Both&quot; means that the model also finds it unusual for this user.
      </p>
      {data && data.notEnoughActivity.length > 0 && (
        <section className="panel text-panel" aria-labelledby="new-users">
          <h2 id="new-users">Not enough activity yet</h2>
          <p>
            These users have too little history for the model. Only the rules check them. The model
            needs 20 actions on 7 different days.
          </p>
          <ul className="name-list">
            {data.notEnoughActivity.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
        </section>
      )}
      {data && <ClosedWarnings warnings={data.closed} />}
      <HowWellItWorks />
      {reviewed && (
        <ReviewDialog
          session={session}
          warning={reviewed}
          onError={props.onError}
          onHandled={() => {
            close(reviewed, "handled");
          }}
          onClose={() => {
            setReviewed(undefined);
          }}
        />
      )}
    </main>
  );
}
