import type { AuditEntry } from "./api";
import { formatSize } from "./format";

const ACTIONS: Record<string, string> = {
  "login.succeeded": "Logged in",
  "login.failed": "Failed login",
  logout: "Logged out",
  "user.signed_up": "Signed up",
  "user.activated": "Activated the account",
  "user.disabled": "Disabled a user",
  "user.enabled": "Enabled a user",
  "user.space_limit_changed": "Changed a space limit",
  "password.changed": "Changed the password",
  "account.name_changed": "Changed the name of the account",
  "account.contact_changed": "Changed the email or phone",
  "account.deleted": "Deleted the account",
  "recovery.started": "Started a recovery",
  "recovery.finished": "Finished a recovery",
  "recovery.failed": "Failed recovery",
  "recovery.code_changed": "Created a new recovery code",
  "file.uploaded": "Uploaded a file",
  "file.download_started": "Downloaded a file",
  "file.deleted": "Deleted a file",
  "file.shared": "Shared a file",
  "file.share_removed": "Removed access to a file",
  "upload.cancelled": "Cancelled an upload",
  "invite.created": "Created an invite",
  "invite.removed": "Removed an invite",
  "settings.sign_up_changed": "Changed the sign-up mode",
  "settings.user_limit_changed": "Changed the normal limit",
  "settings.total_limit_changed": "Changed the total limit",
  "warning.fine": "Closed a warning as fine",
  "warning.handled": "Closed a warning as handled",
  "storage.repaired": "Repaired the storage",
};

export function auditAction({ action }: AuditEntry): string {
  return ACTIONS[action] ?? action;
}

/** Who did it. A failed login has only the account that somebody tried to open. */
export function auditUser(entry: AuditEntry): string {
  if (entry.actorUsername) return entry.actorUsername;
  if (entry.actorId) return "A removed account";
  if (entry.action === "login.failed" || entry.action === "recovery.failed") {
    return entry.targetUsername ? `Somebody, as ${entry.targetUsername}` : "Unknown user";
  }
  return "Command on the server";
}

/** The rest of the entry. A file has no name here, because the server does not know it. */
export function auditDetails(entry: AuditEntry): string {
  const { details, targetId, targetUsername, receiverUsername, actorId, action } = entry;
  const parts: string[] = [];
  if (action.startsWith("file.") || action.startsWith("upload.")) {
    parts.push(`File ${(targetId ?? "").slice(0, 8)}`);
  } else if (targetUsername && targetId !== actorId && actorId) parts.push(targetUsername);
  if (receiverUsername) parts.push(`${action === "file.shared" ? "with" : "for"} ${receiverUsername}`);
  if (typeof details["mode"] === "string") parts.push(details["mode"]);
  if (details["limit"] === "normal") parts.push("normal limit");
  if (action === "invite.created" && details["role"] === "admin") parts.push("for an admin");
  if (details["invited"] === "yes") parts.push("with an invite");
  return parts.join(" ");
}

export function auditSize({ details }: AuditEntry): string {
  return typeof details["size"] === "number" ? formatSize(details["size"]) : "";
}
