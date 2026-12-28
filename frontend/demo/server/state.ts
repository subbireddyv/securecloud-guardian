import type { ActivityWarning, AppSettings, AuditEntry, Role } from "../../src/api";
import type { Bytes } from "../../src/crypto/bytes";
import { NODES } from "../../src/nodes";

export interface User {
  id: string;
  username: string;
  role: Role;
  state: "active" | "disabled";
  createdAt: string;
  publicKey: string;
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
  fileHash: string;
  /** The wrapped file key of each person with access, by user ID. */
  keys: Map<string, { senderId: string; wrappedKey: string; createdAt: string }>;
}

export interface Invite {
  id: string;
  createdAt: string;
  expiresAt: string;
}

export type LogEntry = Pick<AuditEntry, "occurredAt" | "actorId" | "action" | "targetId" | "details">;

const MEGABYTE = 1024 * 1024;

/** What the real app keeps in PostgreSQL. Here it is only in the memory of the page. */
export class Database {
  readonly users = new Map<string, User>();
  readonly files = new Map<string, StoredFile>();
  /** The file of each upload, by upload ID. */
  readonly uploads = new Map<string, string>();
  readonly invites = new Map<string, Invite>();
  readonly log: LogEntry[] = [];
  warnings: ActivityWarning[] = [];
  settings: AppSettings = {
    openSignUp: false,
    userLimitBytes: 25 * MEGABYTE,
    totalLimitBytes: 100 * MEGABYTE,
  };
}

/** One of the five nodes: a store of pieces that can be switched off. */
export class Node {
  isUp = true;
  readonly #pieces = new Map<string, Bytes>();

  save(fileId: string, chunk: number, piece: Bytes): boolean {
    if (this.isUp) this.#pieces.set(`${fileId}/${String(chunk)}`, piece);
    return this.isUp;
  }

  read(fileId: string, chunk: number): Bytes | undefined {
    return this.isUp ? this.#pieces.get(`${fileId}/${String(chunk)}`) : undefined;
  }

  deleteFile(fileId: string): void {
    for (const key of this.#pieces.keys()) if (key.startsWith(`${fileId}/`)) this.#pieces.delete(key);
  }
}

export const makeNodes = () => new Map(NODES.map((name) => [name, new Node()]));
