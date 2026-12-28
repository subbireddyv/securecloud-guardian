import { useState } from "react";

import { useAdminData, type AdminPageProps } from "../adminData";
import type { InviteSummary, Session } from "../api";
import { ChangeResult } from "../components/ChangeResult";
import { CopyButton } from "../components/CopyButton";
import { LoadProblem } from "../components/PageProblems";
import { StateLabel } from "../components/StateLabel";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "../components/Table";
import { formatDate } from "../format";

const load = (session: Session) => session.admin.listInvites();

function InviteState({ invite }: { invite: InviteSummary }) {
  if (!invite.used) return <StateLabel look="warning" text="Waiting" />;
  return <StateLabel look="good" text={invite.usedBy ? `Used by ${invite.usedBy}` : "Used"} />;
}

export function InvitesPage(props: AdminPageProps) {
  const { session } = props;
  const { data, loadProblem, problem, done, busy, refresh, change } = useAdminData(props, load);
  const [created, setCreated] = useState<{ token: string; expiresAt: string }>();

  return (
    <main id="main" className="page">
      <div className="page-title">
        <h1 tabIndex={-1}>Invites</h1>
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() =>
            void change(async () => {
              setCreated(await session.admin.createInvite());
            }, "The invite is ready. Copy the code now.")
          }
        >
          Create an invite
        </button>
      </div>
      <p className="quiet">
        An invite code creates one account with the role User. It works in both sign-up modes. Only
        the person who runs the server can invite an admin, with a command.
      </p>
      <LoadProblem text={loadProblem} onRetry={() => void refresh()} />
      <ChangeResult problem={problem} done={done} />
      {created && (
        <section className="panel text-panel" aria-labelledby="new-invite">
          <h2 id="new-invite">New invite code</h2>
          <code className="invite-code" data-testid="invite-code">
            {created.token}
          </code>
          <div className="button-row">
            <CopyButton text={created.token} label="Copy the code" />
            <button
              type="button"
              className="button is-plain"
              onClick={() => {
                setCreated(undefined);
              }}
            >
              Hide the code
            </button>
          </div>
          <p className="quiet">
            It is shown only now and works once, until {formatDate(created.expiresAt)}. Send it to one
            person in a private way.
          </p>
        </section>
      )}
      {data && data.length > 0 && (
        <Table className="invite-table" aria-label="Invites">
          <TableHeader columns={["Created", "Role", "State", "Valid until", "Actions"]} />
          <TableBody>
            {data.map((invite) => (
              <TableRow key={invite.id}>
                <TableRowHeader>{formatDate(invite.createdAt)}</TableRowHeader>
                <TableCell label="Role">{invite.role === "admin" ? "Admin" : "User"}</TableCell>
                <TableCell label="State">
                  <InviteState invite={invite} />
                </TableCell>
                <TableCell label="Valid until">{formatDate(invite.expiresAt)}</TableCell>
                <TableCell className="row-actions">
                  {!invite.used && (
                    <div>
                      <button
                        type="button"
                        className="button is-plain"
                        disabled={busy}
                        onClick={() => {
                          setCreated(undefined);
                          void change(() => session.admin.removeInvite(invite.id), "The invite is removed.");
                        }}
                      >
                        Remove
                        <span className="visually-hidden"> the invite from {formatDate(invite.createdAt)}</span>
                      </button>
                    </div>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <p role="status" className={data?.length === 0 ? "panel empty" : ""}>
        {data?.length === 0 && "No invites at the moment."}
      </p>
    </main>
  );
}
