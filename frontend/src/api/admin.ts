import { getJson, postJson, putJson, remove } from "./http";
import type { Role } from "./session";

export interface UserSummary {
  id: string;
  username: string;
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
  createInvite(): Promise<{ token: string; expiresAt: string }> {
    return postJson("/invites", {}, this.#signal);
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

  /** The newest entries first. Pass the last ID to get the next page. */
  readAuditLog(before?: number): Promise<AuditEntry[]> {
    return getJson(before === undefined ? "/audit" : `/audit?before=${String(before)}`, this.#signal);
  }
}
