/**
 * Plays the server and the five nodes of the real app inside the page. It answers the same
 * requests with the same checks and refusals, so the pages and the encryption do not change.
 * docs/demo.md lists what is different.
 */
import { fromBase64Url, toBase64Url } from "../../src/api/encoding";
import { isEqual, randomBytes, sha256, type Bytes } from "../../src/crypto/bytes";
import { CHUNK_SIZE, chunkCount, hashFile, MAX_UPLOAD_SIZE } from "../../src/crypto/fileFormat";
import { NODES, NODES_TO_READ, NODES_TO_SAVE } from "../../src/nodes";
import { NotEnoughPiecesError, type Splitter } from "../pieces";
import { Database, makeNodes, type LogEntry, type StoredFile, type User } from "./state";

const TAG_BYTES = 16;
const AUDIT_PAGE = 100;
const DAY_MS = 24 * 60 * 60 * 1000;
const INVITE_MS = 7 * DAY_MS;
/** Splitting takes only milliseconds here. A short wait makes the way to the nodes visible. */
const WAIT_MS = 900;

class Refusal extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

const notFound = () => new Refusal(404, "not_found");
const now = () => new Date().toISOString();
const storedSize = ({ size, chunkCount: chunks }: StoredFile) => size + chunks * TAG_BYTES;

interface Call {
  /** The parts of the path that the route leaves open. */
  ids: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
  bytes: Bytes;
}

type Reply = object | undefined;
type Route = [method: string, path: RegExp, who: "user" | "admin" | "anyone", answer: (call: Call, caller: User) => Reply | Promise<Reply>];

export class DemoServer {
  readonly database = new Database();
  readonly nodes = makeNodes();
  /** Off while the sample files are made. */
  waits = false;
  readonly #splitter: Splitter;
  readonly #listeners = new Set<() => void>();
  readonly #switchListeners = new Set<() => void>();
  readonly #downloads = new Set<string>();
  #callerId: string | undefined;
  #version = 0;

  constructor(splitter: Splitter) {
    this.#splitter = splitter;
  }

  /** For React: the number changes with every change on the server. */
  readonly version = (): number => this.#version;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly onSwitch = (listener: () => void): (() => void) => {
    this.#switchListeners.add(listener);
    return () => {
      this.#switchListeners.delete(listener);
    };
  };

  #changed(): void {
    this.#version += 1;
    for (const listener of this.#listeners) listener();
  }

  isUp(node: string): boolean {
    return this.nodes.get(node)?.isUp ?? false;
  }

  switchNode(name: string, isUp: boolean): void {
    const node = this.nodes.get(name);
    if (!node) return;
    node.isUp = isUp;
    this.#changed();
    for (const listener of this.#switchListeners) listener();
  }

  /** Takes the place of the password login, which the demo does not have. */
  logIn(username: string): User | undefined {
    const user = this.#findUser(username);
    if (user?.state !== "active") return undefined;
    this.#callerId = user.id;
    this.record({ actorId: user.id, action: "login.succeeded", targetId: user.id });
    this.#changed();
    return user;
  }

  record(entry: Omit<LogEntry, "occurredAt" | "details"> & Partial<LogEntry>): void {
    this.database.log.push({ occurredAt: now(), details: {}, ...entry });
  }

  /** Has the shape of fetch, so the website's own client code can be used without changes. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(path, "http://demo.invalid");
    try {
      const reply = await this.#answer(init.method ?? "GET", url, init.body);
      init.signal?.throwIfAborted();
      if (reply === undefined) return new Response(null, { status: 204 });
      if (reply instanceof Uint8Array) return new Response(reply as Bytes);
      return Response.json(reply);
    } catch (error) {
      if (!(error instanceof Refusal)) throw error;
      return Response.json({ detail: error.code }, { status: error.status });
    } finally {
      this.#changed();
    }
  }

  async #answer(method: string, url: URL, body: RequestInit["body"]): Promise<Reply> {
    for (const [routeMethod, pattern, who, answer] of this.#routes) {
      const match = routeMethod === method && pattern.exec(url.pathname);
      if (!match) continue;
      const caller = this.#requireCaller();
      if (who !== "anyone" && caller.role !== who) throw new Refusal(403, "not_allowed");
      const call = {
        ids: match.slice(1).map(decodeURIComponent),
        query: url.searchParams,
        body: typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : {},
        bytes: body instanceof Uint8Array ? (body.slice() as Bytes) : new Uint8Array(),
      };
      return answer(call, caller);
    }
    throw notFound();
  }

  #requireCaller(): User {
    const caller = this.database.users.get(this.#callerId ?? "");
    if (caller?.state !== "active") throw new Refusal(401, "login_required");
    return caller;
  }

  #findUser(username: string): User | undefined {
    return [...this.database.users.values()].find((user) => user.username === username);
  }

  #name(userId: unknown): string | null {
    return this.database.users.get(String(userId))?.username ?? null;
  }

  #usedBy(ownerId?: string): number {
    return [...this.database.files.values()]
      .filter((file) => ownerId === undefined || file.ownerId === ownerId)
      .reduce((sum, file) => sum + storedSize(file), 0);
  }

  #limitOf(user: User): number {
    return user.ownLimitBytes ?? this.database.settings.userLimitBytes;
  }

  async #wait(): Promise<void> {
    if (this.waits) await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }

  readonly #routes: Route[] = [
    ["GET", /^\/account$/, "anyone", (_, user) => ({
      userId: user.id,
      createdAt: user.createdAt,
      usedBytes: this.#usedBy(user.id),
      limitBytes: this.#limitOf(user),
    })],
    ["POST", /^\/logout$/, "anyone", (_, user) => {
      this.record({ actorId: user.id, action: "logout", targetId: user.id });
      this.#callerId = undefined;
      return undefined;
    }],
    ["GET", /^\/known-keys$/, "user", (_, user) => user.knownKeys],
    ["PUT", /^\/known-keys$/, "user", ({ body }, user) => {
      const { version } = user.knownKeys;
      if (body["version"] !== version) throw new Refusal(409, "known_keys_changed");
      user.knownKeys = { version: version + 1, record: String(body["record"]) };
      return undefined;
    }],

    ["POST", /^\/uploads$/, "user", ({ body }, user) => this.#startUpload(Number(body["size"]), user)],
    ["PUT", /^\/uploads\/([^/]+)\/chunks\/(\d+)$/, "user", ({ ids, bytes }, user) =>
      this.#saveChunk(this.#openUpload(ids[0], user), Number(ids[1]), bytes)],
    ["POST", /^\/uploads\/([^/]+)\/finish$/, "user", ({ ids, body }, user) =>
      this.#finishUpload(this.#openUpload(ids[0], user), body, user)],
    ["DELETE", /^\/uploads\/([^/]+)$/, "user", ({ ids }, user) => {
      const file = this.#openUpload(ids[0], user);
      this.#deleteFile(file);
      this.#recordFile("upload.cancelled", user, file);
      return undefined;
    }],

    ["GET", /^\/files$/, "user", (_, user) => this.#listFiles(user)],
    ["GET", /^\/files\/([^/]+)\/chunks\/(\d+)$/, "user", ({ ids }, user) =>
      this.#loadChunk(ids[0], Number(ids[1]), user)],
    ["DELETE", /^\/files\/([^/]+)$/, "user", ({ ids }, user) => {
      const file = this.#ownFile(ids[0], user);
      this.#deleteFile(file);
      this.#recordFile("file.deleted", user, file);
      return undefined;
    }],
    ["GET", /^\/receivers\/([^/]+)$/, "user", ({ ids }) => {
      const person = this.#findUser(ids[0] ?? "");
      if (person?.state !== "active" || person.role !== "user") throw notFound();
      return { userId: person.id, username: person.username, publicKey: person.publicKey };
    }],
    ["GET", /^\/files\/([^/]+)\/shares$/, "user", ({ ids }, user) =>
      [...this.#ownFile(ids[0], user).keys]
        .filter(([receiverId]) => receiverId !== user.id)
        .map(([userId, { createdAt }]) => ({ userId, username: this.#name(userId) ?? "", createdAt }))
        .sort((a, b) => a.username.localeCompare(b.username))],
    ["POST", /^\/files\/([^/]+)\/shares$/, "user", ({ ids, body }, user) => {
      const file = this.#ownFile(ids[0], user);
      const receiver = this.database.users.get(String(body["receiverId"]));
      if (receiver?.state !== "active" || receiver.role !== "user") throw new Refusal(404, "receiver_not_found");
      if (file.keys.has(receiver.id)) throw new Refusal(409, "already_shared");
      file.keys.set(receiver.id, { senderId: user.id, wrappedKey: String(body["wrappedKey"]), createdAt: now() });
      this.#recordFile("file.shared", user, file, receiver.id);
      return undefined;
    }],
    ["DELETE", /^\/files\/([^/]+)\/shares\/([^/]+)$/, "user", ({ ids }, user) => {
      const file = this.#ownFile(ids[0], user);
      const receiverId = ids[1] ?? "";
      if (receiverId === user.id) throw new Refusal(409, "cannot_remove_owner");
      if (!file.keys.delete(receiverId)) throw notFound();
      this.#recordFile("file.share_removed", user, file, receiverId);
      return undefined;
    }],

    ["GET", /^\/overview$/, "admin", () => this.#overview()],
    ["GET", /^\/users$/, "admin", () =>
      [...this.database.users.values()]
        .map(({ id, username, role, state, createdAt, ownLimitBytes }) => ({
          id, username, role, state, createdAt, ownLimitBytes, usedBytes: this.#usedBy(id),
        }))
        .sort((a, b) => a.username.localeCompare(b.username))],
    ["POST", /^\/users\/([^/]+)\/(disable|enable)$/, "admin", ({ ids }, admin) => {
      if (ids[0] === admin.id) throw new Refusal(409, "cannot_disable_yourself");
      const state = ids[1] === "enable" ? "active" : "disabled";
      const user = this.database.users.get(ids[0] ?? "");
      if (!user || user.state === state) throw notFound();
      user.state = state;
      this.record({ actorId: admin.id, action: `user.${ids[1] ?? ""}d`, targetId: user.id });
      return undefined;
    }],
    ["PUT", /^\/users\/([^/]+)\/space-limit$/, "admin", ({ ids, body }, admin) => {
      const user = this.database.users.get(ids[0] ?? "");
      if (user?.role !== "user") throw notFound();
      user.ownLimitBytes = body["limitBytes"] === null ? null : Number(body["limitBytes"]);
      const details: LogEntry["details"] =
        user.ownLimitBytes === null ? { limit: "normal" } : { size: user.ownLimitBytes };
      this.record({ actorId: admin.id, action: "user.space_limit_changed", targetId: user.id, details });
      return undefined;
    }],
    ["GET", /^\/invites$/, "admin", () =>
      [...this.database.invites.values()]
        .map((invite) => ({ ...invite, role: "user", used: false, usedBy: null }))
        .reverse()],
    ["POST", /^\/invites$/, "admin", (_, admin) => {
      const id = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + INVITE_MS).toISOString();
      this.database.invites.set(id, { id, createdAt: now(), expiresAt });
      this.record({ actorId: admin.id, action: "invite.created", targetId: id });
      return { token: toBase64Url(randomBytes(32)), expiresAt };
    }],
    ["DELETE", /^\/invites\/([^/]+)$/, "admin", ({ ids }, admin) => {
      const id = ids[0] ?? "";
      if (!this.database.invites.delete(id)) throw notFound();
      this.record({ actorId: admin.id, action: "invite.removed", targetId: id });
      return undefined;
    }],
    ["GET", /^\/settings$/, "admin", () => this.database.settings],
    ["PUT", /^\/settings$/, "admin", ({ body }, admin) => {
      const old = this.database.settings;
      const openSignUp = body["openSignUp"] === true;
      const userLimitBytes = Number(body["userLimitBytes"]);
      const totalLimitBytes = Number(body["totalLimitBytes"]);
      this.database.settings = { openSignUp, userLimitBytes, totalLimitBytes };
      const changed = (action: string, details: LogEntry["details"]) => {
        this.record({ actorId: admin.id, action: `settings.${action}`, targetId: null, details });
      };
      if (old.openSignUp !== openSignUp) changed("sign_up_changed", { mode: openSignUp ? "open" : "invite only" });
      if (old.userLimitBytes !== userLimitBytes) changed("user_limit_changed", { size: userLimitBytes });
      if (old.totalLimitBytes !== totalLimitBytes) changed("total_limit_changed", { size: totalLimitBytes });
      return undefined;
    }],
    ["GET", /^\/audit$/, "admin", ({ query }) => this.#auditPage(query)],
    ["GET", /^\/warnings$/, "admin", () => ({
      running: true,
      checkedAt: now(),
      open: this.database.warnings.filter(({ state }) => state === "open").sort((a, b) => b.score - a.score),
      closed: this.database.warnings.filter(({ state }) => state !== "open"),
      notEnoughActivity: ["maya", "tom"].filter((name) => this.#findUser(name)?.state === "active"),
    })],
    ["POST", /^\/warnings\/(\d+)\/close$/, "admin", ({ ids, body }, admin) => {
      const id = Number(ids[0]);
      const state = body["state"] === "fine" ? "fine" : "handled";
      const found = this.database.warnings.find(
        (warning) => warning.id === id && warning.state === "open" && warning.score === body["score"],
      );
      if (!found) throw notFound();
      const closed = { ...found, state, closedBy: admin.username, closedAt: now() } as const;
      this.database.warnings = [closed, ...this.database.warnings.filter((warning) => warning !== found)];
      this.record({ actorId: admin.id, action: `warning.${state}`, targetId: found.userId });
      return undefined;
    }],
  ];

  #recordFile(action: string, actor: User, file: StoredFile, receiver?: string): void {
    const details = { size: file.size, ...(receiver && { receiver }) };
    this.record({ actorId: actor.id, action, targetId: file.id, details });
  }

  #startUpload(size: number, owner: User): Reply {
    if (!Number.isInteger(size) || size < 0 || size > MAX_UPLOAD_SIZE) throw new Refusal(422, "bad_request");
    const file: StoredFile = {
      id: crypto.randomUUID(),
      ownerId: owner.id,
      size,
      chunkCount: chunkCount(size),
      chunks: [],
      createdAt: now(),
      isReady: false,
      encryptedDetails: "",
      fileHash: "",
      keys: new Map(),
    };
    if (this.#usedBy(owner.id) + storedSize(file) > this.#limitOf(owner)) {
      throw new Refusal(413, "storage_limit_reached");
    }
    if (this.#usedBy() + storedSize(file) > this.database.settings.totalLimitBytes) {
      throw new Refusal(507, "system_full");
    }
    const uploadId = crypto.randomUUID();
    this.database.files.set(file.id, file);
    this.database.uploads.set(uploadId, file.id);
    return { uploadId, fileId: file.id };
  }

  #openUpload(uploadId: string | undefined, owner: User): StoredFile {
    const file = this.database.files.get(this.database.uploads.get(uploadId ?? "") ?? "");
    if (file?.ownerId !== owner.id) throw notFound();
    if (file.isReady) throw new Refusal(409, "upload_finished");
    return file;
  }

  async #saveChunk(file: StoredFile, number: number, bytes: Bytes): Promise<Reply> {
    if (number >= file.chunkCount) throw new Refusal(400, "wrong_chunk_number");
    const size = Math.min(CHUNK_SIZE, file.size - number * CHUNK_SIZE) + TAG_BYTES;
    if (bytes.length !== size) throw new Refusal(400, "wrong_chunk_size");
    const hash = await sha256(bytes);
    const saved = file.chunks[number];
    if (saved) {
      if (isEqual(saved.hash, hash)) return { storedOn: saved.storedOn };
      throw new Refusal(409, "chunk_already_saved");
    }
    const pieces = this.#splitter.split(bytes);
    const pieceHashes = await Promise.all(pieces.map(sha256));
    await this.#wait();
    // The upload can be cancelled during the wait.
    if (!this.database.files.has(file.id)) throw notFound();
    const storedOn = NODES.filter((name, i) => {
      const piece = pieces[i];
      return piece && this.nodes.get(name)?.save(file.id, number, piece);
    });
    if (storedOn.length < NODES_TO_SAVE) throw new Refusal(503, "not_enough_nodes");
    file.chunks[number] = { size, hash, pieceHashes, storedOn };
    return { storedOn };
  }

  async #finishUpload(file: StoredFile, body: Call["body"], owner: User): Promise<Reply> {
    const hashes = file.chunks.flatMap((chunk) => (chunk ? [chunk.hash] : []));
    if (hashes.length !== file.chunkCount) throw new Refusal(409, "chunks_missing");
    const encryptedDetails = String(body["encryptedDetails"]);
    const fileHash = String(body["fileHash"]);
    const expected = await hashFile(file.id, fromBase64Url(encryptedDetails), hashes);
    if (toBase64Url(expected) !== fileHash) throw new Refusal(422, "wrong_file_hash");
    Object.assign(file, { encryptedDetails, fileHash, isReady: true });
    file.keys.set(owner.id, { senderId: owner.id, wrappedKey: String(body["wrappedKey"]), createdAt: now() });
    this.#recordFile("file.uploaded", owner, file);
    return undefined;
  }

  #ownFile(fileId: string | undefined, owner: User): StoredFile {
    const file = this.database.files.get(fileId ?? "");
    if (!file?.isReady || file.ownerId !== owner.id) throw notFound();
    return file;
  }

  #deleteFile(file: StoredFile): void {
    this.database.files.delete(file.id);
    for (const node of this.nodes.values()) node.deleteFile(file.id);
  }

  #listFiles(user: User): Reply {
    return [...this.database.files.values()].reverse().flatMap((file) => {
      const access = file.keys.get(user.id);
      if (!file.isReady || !access) return [];
      const gaps = new Set(
        file.chunks.map((chunk) => NODES.filter((node) => !chunk?.storedOn.includes(node)).join()),
      );
      return [{
        id: file.id,
        size: file.size,
        chunks: file.chunkCount,
        createdAt: file.createdAt,
        encryptedDetails: file.encryptedDetails,
        fileHash: file.fileHash,
        wrappedKey: access.wrappedKey,
        senderId: access.senderId,
        senderUsername: this.#name(access.senderId),
        senderPublicKey: this.database.users.get(access.senderId)?.publicKey,
        missingPieces: [...gaps].filter(Boolean).map((gap) => gap.split(",")),
        sharedWith:
          file.ownerId === user.id
            ? [...file.keys.keys()].filter((id) => id !== user.id).map((id) => this.#name(id)).sort()
            : [],
      }];
    });
  }

  async #loadChunk(fileId: string | undefined, number: number, user: User): Promise<Bytes> {
    const file = this.database.files.get(fileId ?? "");
    const chunk = file?.chunks[number];
    if (!file?.isReady || !file.keys.has(user.id) || !chunk) throw notFound();
    const download = `${user.id}/${file.id}`;
    if (number === 0 || !this.#downloads.has(download)) {
      this.#downloads.add(download);
      this.#recordFile("file.download_started", user, file);
    }
    await this.#wait();
    const pieces = await Promise.all(
      NODES.map(async (name, i) => {
        const piece = this.nodes.get(name)?.read(file.id, number);
        const expected = chunk.pieceHashes[i];
        return piece && expected && isEqual(await sha256(piece), expected) ? piece : undefined;
      }),
    );
    try {
      return this.#splitter.rebuild(pieces, chunk.size);
    } catch (error) {
      if (error instanceof NotEnoughPiecesError) throw new Refusal(503, "not_enough_nodes");
      throw error;
    }
  }

  #overview(): Reply {
    const { users, files, settings, warnings, log } = this.database;
    const people = [...users.values()];
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const recent = (name: string) =>
      log.filter(({ action, occurredAt }) => action === name && occurredAt > since).length;
    return {
      activeUsers: people.filter(({ state }) => state === "active").length,
      waitingUsers: 0,
      disabledUsers: people.filter(({ state }) => state === "disabled").length,
      files: [...files.values()].filter(({ isReady }) => isReady).length,
      usedBytes: this.#usedBy(),
      totalLimitBytes: settings.totalLimitBytes,
      openSignUp: settings.openSignUp,
      logins: recent("login.succeeded"),
      failedLogins: recent("login.failed"),
      uploads: recent("file.uploaded"),
      downloads: recent("file.download_started"),
      openWarnings: warnings.filter(({ state }) => state === "open").length,
    };
  }

  #auditPage(query: URLSearchParams): Reply {
    const before = Number(query.get("before") ?? Infinity);
    const user = query.get("user");
    return this.database.log
      .map((entry, i) => ({
        ...entry,
        id: i + 1,
        actorUsername: this.#name(entry.actorId),
        targetUsername: this.#name(entry.targetId),
        receiverUsername: this.#name(entry.details["receiver"]),
      }))
      .filter(({ id, actorId, targetId }) => id < before && (user === null || actorId === user || targetId === user))
      .reverse()
      .slice(0, AUDIT_PAGE);
  }
}

/** What the health check of the real server answers. */
export function healthReply(server: DemoServer): Response {
  const up = NODES.filter((node) => server.isUp(node)).length;
  const status = up < NODES_TO_READ ? "down" : up < NODES.length ? "degraded" : "ok";
  const nodes = NODES.map((node) => [node, server.isUp(node) ? "up" : "down"]);
  const services = { database: "up", auth: "up", ...Object.fromEntries(nodes) };
  return Response.json({ status, services }, { status: status === "down" ? 503 : 200 });
}
