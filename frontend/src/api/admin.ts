import { getJson, postJson, putJson, remove } from "./http";
import type { Role } from "./session";

export interface UserSummary {
  id: string;
  username: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  role: Role;
  state: "pending" | "active" | "disabled";
  createdAt: string;
  usedBytes: number;
  /** Null if the normal limit from the settings applies. */
  ownLimitBytes: number | null;
}

export interface InviteSummary {
  id: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
  used: boolean;
  usedBy: string | null;
}

export interface NewInvite {
  token: string;
  expiresAt: string;
}

export interface AuditEntry {
  id: number;
  occurredAt: string;
  actorId: string | null;
  actorUsername: string | null;
  action: string;
  targetId: string | null;
  targetUsername: string | null;
  receiverUsername: string | null;
  details: Record<string, string | number>;
}

export interface Overview {
  activeUsers: number;
  waitingUsers: number;
  disabledUsers: number;
  files: number;
  usedBytes: number;
  totalLimitBytes: number;
  openSignUp: boolean;
  logins: number;
  failedLogins: number;
  uploads: number;
  downloads: number;
  openWarnings: number;
}

export interface ActivityWarning {
  id: number;
  userId: string;
  username: string;
  /** The end of the ten minutes in which it was noticed, or became clearly worse. */
  windowEnd: string;
  /** From 0 to 100. It is not a probability. */
  score: number;
  foundBy: "rule" | "model" | "both";
  reason: string;
  state: "open" | "fine" | "handled";
  closedBy: string | null;
  closedAt: string | null;
}

export interface ActivityWarnings {
  /** False if the activity service has not finished a check for a while. */
  running: boolean;
  checkedAt: string | null;
  open: ActivityWarning[];
  closed: ActivityWarning[];
  notEnoughActivity: string[];
}

export interface AppSettings {
  openSignUp: boolean;
  userLimitBytes: number;
  totalLimitBytes: number;
}

/** The server refuses all of this for anyone who is not an admin. */
export class AdminApi {
  readonly #signal: AbortSignal;

  constructor(signal: AbortSignal) {
    this.#signal = signal;
  }

  overview(): Promise<Overview> {
    return getJson("/overview", this.#signal);
  }

  listUsers(): Promise<UserSummary[]> {
    return getJson("/users", this.#signal);
  }

  disableUser(userId: string): Promise<void> {
    return postJson(`/users/${userId}/disable`, {}, this.#signal);
  }

  enableUser(userId: string): Promise<void> {
    return postJson(`/users/${userId}/enable`, {}, this.#signal);
  }

  /** Null brings back the normal limit from the settings. */
  setSpaceLimit(userId: string, limitBytes: number | null): Promise<void> {
    return putJson(`/users/${userId}/space-limit`, { limitBytes }, this.#signal);
  }

  listInvites(): Promise<InviteSummary[]> {
    return getJson("/invites", this.#signal);
  }

  /** The token is shown only now. The server keeps its hash. */
  createInvite(): Promise<NewInvite> {
    return postJson("/invites", {}, this.#signal);
  }

  /** Needs a new proof of the admin's password. See "inviteAdmin" in account.ts. */
  createAdminInvite(proof: { loginId: string; loginFinish: string }): Promise<NewInvite> {
    return postJson("/invites/admin", proof, this.#signal);
  }

  removeInvite(inviteId: string): Promise<void> {
    return remove(`/invites/${inviteId}`, { signal: this.#signal });
  }

  readSettings(): Promise<AppSettings> {
    return getJson("/settings", this.#signal);
  }

  changeSettings(settings: AppSettings): Promise<void> {
    return putJson("/settings", settings, this.#signal);
  }

  /** The newest entries first. Pass the last ID as "before" to get the next page. */
  readAuditLog({ before, user }: { before?: number | undefined; user?: string } = {}): Promise<AuditEntry[]> {
    const query = new URLSearchParams();
    if (before !== undefined) query.set("before", String(before));
    if (user !== undefined) query.set("user", user);
    return getJson(`/audit?${query.toString()}`, this.#signal);
  }

  listWarnings(): Promise<ActivityWarnings> {
    return getJson("/warnings", this.#signal);
  }

  /** Changes only the warning, never the user. Refused if the score has changed since it was read. */
  closeWarning({ id, score }: ActivityWarning, state: "fine" | "handled"): Promise<void> {
    return postJson(`/warnings/${String(id)}/close`, { state, score }, this.#signal);
  }
}
