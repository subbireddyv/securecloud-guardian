import { useState } from "react";

import { useAdminData, type AdminPageProps } from "../adminData";
import type { Session, UserSummary } from "../api";
import { ChangeResult } from "../components/ChangeResult";
import { Dialog } from "../components/Dialog";
import { LoadProblem } from "../components/PageProblems";
import { SearchField } from "../components/SearchField";
import { SpaceLimitDialog } from "../components/SpaceLimitDialog";
import { StateLabel } from "../components/StateLabel";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "../components/Table";
import { formatDate, formatSize } from "../format";

const load = async (session: Session) => {
  const [users, settings] = await Promise.all([session.admin.listUsers(), session.admin.readSettings()]);
  return { users, normalLimit: settings.userLimitBytes };
};

const STATES = {
  active: <StateLabel look="good" text="Active" />,
  pending: <StateLabel look="warning" text="Waiting" />,
  disabled: <StateLabel look="bad" text="Disabled" />,
};

/** Looks in every detail, and ignores spaces in a phone number. It runs only in this browser. */
function userMatches(user: UserSummary, search: string): boolean {
  const wanted = search.trim().toLocaleLowerCase();
  const { username, firstName, lastName, email, phone } = user;
  const texts = [username, `${firstName ?? ""} ${lastName ?? ""}`, email ?? ""];
  return (
    texts.some((text) => text.toLocaleLowerCase().includes(wanted)) ||
    (/\d/.test(wanted) && (phone ?? "").includes(wanted.replace(/[ ().-]/g, "")))
  );
}

export function UsersPage(props: AdminPageProps) {
  const { session } = props;
  const { data, loadProblem, problem, done, busy, refresh, change } = useAdminData(props, load);
  const [search, setSearch] = useState("");
  const [asked, setAsked] = useState<{ kind: "disable" | "limit"; user: UserSummary }>();
  const found = data?.users.filter((user) => userMatches(user, search));
  const close = () => {
    setAsked(undefined);
  };

  const actions = (user: UserSummary) => (
    <div>
      {user.role === "user" && user.state !== "pending" && (
        <button
          type="button"
          className="button is-plain"
          onClick={() => {
            setAsked({ kind: "limit", user });
          }}
        >
          Set limit<span className="visually-hidden"> for {user.username}</span>
        </button>
      )}
      {user.state === "active" && user.id !== session.userId && (
        <button
          type="button"
          className="button is-plain"
          onClick={() => {
            setAsked({ kind: "disable", user });
          }}
        >
          Disable<span className="visually-hidden"> {user.username}</span>
        </button>
      )}
      {user.state === "disabled" && (
        <button
          type="button"
          className="button is-soft"
          disabled={busy}
          onClick={() =>
            void change(() => session.admin.enableUser(user.id), `${user.username} is enabled.`)
          }
        >
          Enable<span className="visually-hidden"> {user.username}</span>
        </button>
      )}
    </div>
  );

  return (
    <main id="main" className="page">
      <div className="page-title">
        <h1 tabIndex={-1}>Users</h1>
        <div className="page-tools">
          <SearchField label="Search users" value={search} onChange={setSearch} />
        </div>
      </div>
      <LoadProblem text={loadProblem} onRetry={() => void refresh()} />
      <ChangeResult problem={problem} done={done} />
      {data && found && found.length > 0 && (
        <Table className="user-table" aria-label="Users">
          <TableHeader columns={["User", "Email and phone", "Role", "State", "Space used", "Actions"]} />
          <TableBody>
            {found.map((user) => (
              <TableRow key={user.id}>
                <TableRowHeader>
                  {user.username}
                  {user.id === session.userId && <span className="quiet"> (you)</span>}
                  {user.firstName && (
                    <span className="person-name">
                      {user.firstName} {user.lastName}
                    </span>
                  )}
                  <small className="quiet">Since {formatDate(user.createdAt)}</small>
                </TableRowHeader>
                <TableCell label="Email and phone">
                  {user.email ?? <span className="quiet">No email</span>}
                  <small>{user.phone ?? <span className="quiet">No phone</span>}</small>
                </TableCell>
                <TableCell label="Role">{user.role === "admin" ? "Admin" : "User"}</TableCell>
                <TableCell label="State">{STATES[user.state]}</TableCell>
                <TableCell label="Space used">
                  {user.role === "admin"
                    ? "No files"
                    : `${formatSize(user.usedBytes)} of ${formatSize(user.ownLimitBytes ?? data.normalLimit)}`}
                  {user.ownLimitBytes !== null && <small className="quiet">Own limit</small>}
                </TableCell>
                <TableCell className="row-actions">{actions(user)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <p role="status" className={found?.length === 0 ? "panel empty" : ""}>
        {found?.length === 0 && "No user has that name, email or phone."}
      </p>

      {asked?.kind === "limit" && (
        <SpaceLimitDialog
          user={asked.user}
          onClose={close}
          onSave={(limit) => {
            close();
            void change(
              () => session.admin.setSpaceLimit(asked.user.id, limit),
              `The limit of ${asked.user.username} is saved.`,
            );
          }}
        />
      )}
      {asked?.kind === "disable" && (
        <Dialog
          title={`Disable ${asked.user.username}?`}
          confirmLabel="Disable"
          danger
          onCancel={close}
          onConfirm={() => {
            close();
            void change(
              () => session.admin.disableUser(asked.user.id),
              `${asked.user.username} is disabled.`,
            );
          }}
        >
          <p>
            They are logged out at once, and running uploads stop. They cannot log in or recover the
            account until an admin enables it. Files that they shared stay available to the people
            who have access.
          </p>
        </Dialog>
      )}
    </main>
  );
}
