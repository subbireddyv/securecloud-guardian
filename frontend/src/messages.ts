import { ApiError } from "./api";
import { IntegrityError } from "./crypto/errors";

const MESSAGES: Record<string, string> = {
  login_failed: "The username or password is wrong. Check both and try again.",
  login_required: "Your login has ended. Log in again to continue.",
  too_many_requests: "Too many requests. Wait one minute, then try again.",
  storage_limit_reached:
    "There is no space left in your storage. Delete files you no longer need, then try again.",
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
  if (error instanceof ApiError) {
    const known = MESSAGES[error.code];
    if (known) return known;
    if (error.status >= 500) return "The server is not answering properly. Try again in a moment.";
    return "The server refused this request. Reload the page and try again.";
  }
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
