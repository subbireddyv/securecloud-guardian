import { useState } from "react";

import { useAdminData, type AdminPageProps } from "../adminData";
import type { AuditEntry, Session } from "../api";
import { auditAction, auditDetails, auditSize, auditUser } from "../auditText";
import { LoadProblem } from "../components/PageProblems";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "../components/Table";
import { formatExactDate } from "../format";

const PAGE = 100;
const load = (session: Session) => session.admin.readAuditLog();

export function AuditPage(props: AdminPageProps) {
  const { data, loadProblem, refresh } = useAdminData(props, load);
  const [older, setOlder] = useState<AuditEntry[]>([]);
  const [atEnd, setAtEnd] = useState(false);
  const [problem, setProblem] = useState<string>();
  const entries = [...(data ?? []), ...older];

  const loadOlder = async () => {
    try {
      const more = await props.session.admin.readAuditLog({ before: entries.at(-1)?.id });
      setOlder([...older, ...more]);
      setAtEnd(more.length < PAGE);
      setProblem(undefined);
    } catch (error) {
      setProblem(props.onError(error));
    }
  };

  return (
    <main id="main" className="page">
      <div className="page-title">
        <h1 tabIndex={-1}>Audit log</h1>
        <button
          type="button"
          className="button is-plain"
          onClick={() => {
            setOlder([]);
            setAtEnd(false);
            void refresh();
          }}
        >
          Load the newest
        </button>
      </div>
      <p className="quiet">
        The newest entries come first. The log never holds file names, passwords, keys, or a name that
        somebody typed for an unknown user.
      </p>
      <LoadProblem text={loadProblem} onRetry={() => void refresh()} />
      {entries.length > 0 && (
        <Table className="audit-table" aria-label="Audit log">
          <TableHeader columns={["Time", "User", "Action", "Details", "Size"]} />
          <TableBody>
            {entries.map((entry) => (
              <TableRow key={entry.id}>
                <TableRowHeader>{formatExactDate(entry.occurredAt)}</TableRowHeader>
                <TableCell label="User">{auditUser(entry)}</TableCell>
                <TableCell label="Action">{auditAction(entry)}</TableCell>
                <TableCell label="Details">{auditDetails(entry)}</TableCell>
                <TableCell label="Size">{auditSize(entry)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <LoadProblem text={problem} onRetry={() => void loadOlder()} />
      {entries.length >= PAGE && !atEnd && (
        <button type="button" className="button is-soft" onClick={() => void loadOlder()}>
          Show older entries
        </button>
      )}
    </main>
  );
}
