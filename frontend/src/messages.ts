import { ApiError } from "./api";
import { IntegrityError, KeyChangedError, RecoveryCodeError, UnreadableError } from "./crypto/errors";

const MESSAGES: Record<string, string> = {
  login_failed: "Wrong user name or password.",
  login_required: "Your login has ended. Log in again to continue.",
  too_many_requests: "Too many requests. Wait one minute, then try again.",
  storage_limit_reached:
    "There is no space left in your storage. Delete files you no longer need, then try again.",
  system_full: "The whole system has no space left. Ask an admin, or try again later.",
  invite_needed: "Sign-up is by invite only. Ask an admin for an invite code.",
  invite_not_valid: "This invite code is wrong, used or too old. Ask an admin for a new one.",
  username_taken: "This user ID is taken. Choose another one.",
  email_taken: "Another account already uses this email address.",
  phone_taken: "Another account already uses this phone number.",
  contact_needed: "An account needs an email address and a phone number.",
  last_admin: "You are the last admin. Give another person admin access first.",
  sign_up_expired: "This sign-up took too long.",
  too_many_new_accounts:
    "Too many new accounts were made in the last hour. Try again later, or ask an admin for an invite code.",
  activation_failed: "The answer of the server was lost. Try to log in. If that fails, sign up again.",
  recovery_failed: "The user ID or recovery code is wrong, or it took too long. Start again.",
  recovery_code_expired:
    "This took too long, or this code was already saved. To be sure, create another new code.",
  password_wrong: "The current password is wrong.",
  already_shared: "This person already has access.",
  receiver_not_found: "This person can no longer receive files.",
  known_keys_changed: "Another tab is changing your list of known keys. Try again.",
  cannot_disable_yourself: "You cannot disable your own account.",
  not_enough_nodes:
    "Not enough storage nodes are up. Try again when the page shows that they are back.",
  not_found: "This file is no longer available. It was deleted, or your access was removed.",
  not_allowed: "Your account is not allowed to do this.",
};

/** What went wrong, and what the person can do. Never shows internal details. */
export function describeError(error: unknown): string {
  if (error instanceof IntegrityError) {
    return "This file is damaged or was changed, so it was not opened. Nothing was saved.";
  }
  if (error instanceof UnreadableError) {
    return "Your browser lost the unlocked file before it was saved. Nothing was saved. Download it again.";
  }
  if (error instanceof KeyChangedError) {
    return "The key of this person has changed. Nothing was shared.";
  }
  if (error instanceof RecoveryCodeError) return `${error.message}.`;
  if (error instanceof ApiError) {
    const known = MESSAGES[error.code];
    if (known) return known;
    if (error.status >= 500) return "The server is not answering properly. Try again in a moment.";
    return "The server refused this request. Reload the page and try again.";
  }
  if (error instanceof DOMException && error.name === "AbortError") return "This was stopped.";
  if (error instanceof DOMException) {
    return "The browser could not read this file. If you moved or changed it, choose it again.";
  }
  if (error instanceof TypeError) {
    return "The server cannot be reached. Check that the app is running, then try again.";
  }
  return "Something went wrong in this browser. Reload the page and try again.";
}

export function sessionEnded(error: unknown): boolean {
  return error instanceof ApiError && error.code === "login_required";
}
