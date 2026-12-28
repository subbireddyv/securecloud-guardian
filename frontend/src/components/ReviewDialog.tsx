import { useEffect, useState } from "react";

import type { ActivityWarning, AuditEntry, Session } from "../api";
import { auditAction, auditDetails, auditSize, auditUser } from "../auditText";
import { formatDate, formatExactDate } from "../format";
import { Link } from "./Link";
import { Modal } from "./Modal";
import { Problem } from "./Problem";

interface ReviewDialogProps {
  session: Session;
  warning: ActivityWarning;
  onError: (error: unknown) => string;
  onHandled: () => void;
  onClose: () => void;
}

/** Shows what the user did, so the admin can decide. Nothing here changes the user. */
export function ReviewDialog({ session, warning, onError, onHandled, onClose }: ReviewDialogProps) {
  const [entries, setEntries] = useState<AuditEntry[]>();
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    session.admin.readAuditLog({ user: warning.userId }).then(setEntries, (error: unknown) => {
      setProblem(onError(error));
    });
  }, [session, warning.userId, onError]);

  return (
    <Modal wide title={`Review ${warning.username}`} onClose={onClose}>
      <p>
        {warning.reason}. Score {warning.score}, {formatDate(warning.windowEnd)}.
      </p>
      <p className="quiet">
        Ask the person in a way that does not use this app. If it was not them, disable the account on
        the <Link href="/admin/users">Users page</Link>.
      </p>
      <h3 id="latest-activity">Latest activity</h3>
      <Problem text={problem} />
      {/* It can be focused, so the keyboard can scroll it. */}
      <div className="activity-list" role="region" aria-labelledby="latest-activity" tabIndex={0}>
        <ul>
          {entries?.map((entry) => (
            <li key={entry.id}>
              <span className="quiet">{formatExactDate(entry.occurredAt)}</span>{" "}
              <span>
                {entry.actorId !== warning.userId && `${auditUser(entry)}: `}
                {[auditAction(entry), auditDetails(entry), auditSize(entry)].filter(Boolean).join(", ")}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <div className="dialog-actions">
        <button type="button" className="button is-plain" onClick={onClose}>
          Close
        </button>
        <button type="button" className="button" onClick={onHandled}>
          Mark as handled
        </button>
      </div>
    </Modal>
  );
}
