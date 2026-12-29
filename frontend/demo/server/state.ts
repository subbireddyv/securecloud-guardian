import type { ActivityWarning, AppSettings, AuditEntry, Role } from "../../src/api";
import type { Bytes } from "../../src/crypto/bytes";

export type LoginKind = "username" | "email" | "phone";

/** One name that a person can log in with. The name itself is not here, only its slow hash. */
export interface Login {
  nameHash: string;
  registrationRecord: string;
  encryptedShare1: string;
}

export interface Details {
  firstName: string;
  lastName: string;
  email: string | null;
  phone: string | null;
}

export interface User {
  id: string;
  username: string;
  role: Role;
  state: "pending" | "active" | "disabled";
  createdAt: string;
  publicKey: string;
  encryptedPrivateKey: string;
  share2: string;
  recoveryProofHash: string;
  /** Missing in data from before the code could be skipped. Then it counts as saved. */
  recoveryCodeSaved?: boolean;
  /** Empty for a sample user, so nobody can log in as one. */
  logins: Partial<Record<LoginKind, Login>>;
  /** Encrypted with a key that only this user's password or recovery code opens. */
  encryptedDetails: string | null;
  /** Only for sample users and the demo admin. */
  madeUpDetails: Details | null;
  knownKeys: { version: number; record: string | null };
  ownLimitBytes: number | null;
}

export interface Chunk {
  size: number;
  hash: Bytes;
  pieceHashes: Bytes[];
  /** The nodes that confirmed their piece. */
  storedOn: string[];
}

export interface StoredFile {
  id: string;
  ownerId: string;
  size: number;
  chunkCount: number;
  chunks: (Chunk | undefined)[];
  createdAt: string;
  isReady: boolean;
  encryptedDetails: string;
  encryptedFolder: string | null;
  fileHash: string;
  /** The wrapped file key of each person with access, by user ID. */
  keys: Map<string, { senderId: string; wrappedKey: string; createdAt: string }>;
}

export interface Invite {
  /** Becomes the ID of the user who takes the invite. */
  id: string;
  tokenHash: string;
  role: Role;
  createdAt: string;
  expiresAt: string;
  used: boolean;
}

export type LogEntry = Pick<AuditEntry, "id" | "occurredAt" | "actorId" | "action" | "targetId" | "details">;

const MEGABYTE = 1024 * 1024;

/** What the real app keeps in PostgreSQL and in its secrets. Here it is stored in this browser. */
export interface Data {
  /** False until the demo admin and the sample data are complete. */
  isComplete: boolean;
  /** The keys of the login server. */
  opaqueSetup: string;
  /** Mixed into the hash of every login name. */
  nameSalt: Bytes;
  adminId: string;
  users: Map<string, User>;
  /** The hashes of the user IDs of deleted accounts. */
  deletedNames: Set<string>;
  files: Map<string, StoredFile>;
  invites: Map<string, Invite>;
  log: LogEntry[];
  warnings: ActivityWarning[];
  settings: AppSettings;
}

export function newData(opaqueSetup: string, nameSalt: Bytes): Data {
  return {
    isComplete: false,
    opaqueSetup,
    nameSalt,
    adminId: "",
    users: new Map(),
    deletedNames: new Set(),
    files: new Map(),
    invites: new Map(),
    log: [],
    warnings: [],
    settings: {
      openSignUp: true,
      userLimitBytes: 25 * MEGABYTE,
      totalLimitBytes: 100 * MEGABYTE,
    },
  };
}
