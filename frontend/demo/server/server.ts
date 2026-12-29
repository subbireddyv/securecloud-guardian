/**
 * Plays the server and the five nodes of the real app inside the page. It answers the same
 * requests with the same checks and refusals, so the pages and the encryption do not change.
 * docs/demo.md lists what is different.
 */
import { fromBase64Url, toBase64Url } from "../../src/api/encoding";
import { isEqual, randomBytes, sha256, utf8, type Bytes } from "../../src/crypto/bytes";
import { CHUNK_SIZE, chunkCount, hashFile, MAX_UPLOAD_SIZE } from "../../src/crypto/fileFormat";
import { NODES, NODES_TO_READ, NODES_TO_SAVE } from "../../src/nodes";
import { NotEnoughPiecesError, type Splitter } from "../pieces";
import { Accounts, newSecrets } from "./accounts";
import { detailsKeys } from "./details";
import { notFound, now, Refusal, type Call, type Reply, type Route } from "./routes";
import { newData, type Data, type LogEntry, type StoredFile, type User } from "./state";
import type { Store } from "./store";

const TAG_BYTES = 16;
const AUDIT_PAGE = 100;
/** The oldest entries go first, so the stored data stays small. */
const MAX_LOG = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;
const INVITE_MS = { user: 7 * DAY_MS, admin: DAY_MS };
/** Splitting takes only milliseconds here. A short wait makes the way to the nodes visible. */
const WAIT_MS = 900;
const HIDDEN = "Hidden in the online demo";

const storedSize = ({ size, chunkCount: chunks }: StoredFile) => size + chunks * TAG_BYTES;

export class DemoServer {
  /** Everything except the pieces. It is saved after every request that changes it. */
  readonly data: Data;
  readonly #store: Store;
  readonly #splitter: Splitter;
  readonly #accounts = new Accounts(this);
  readonly #down = new Set<string>();
  /** The file of each running upload, by upload ID. */
  readonly #uploads = new Map<string, string>();
  readonly #listeners = new Set<() => void>();
  readonly #switchListeners = new Set<() => void>();
  readonly #downloads = new Set<string>();
  #callerId: string | undefined;
  #isSaved = true;
  #version = 0;

  private constructor(data: Data, store: Store, splitter: Splitter) {
    this.data = data;
    this.#store = store;
    this.#splitter = splitter;
  }

  /** Continues with the data of the last visit, or starts with nothing. */
  static async open(store: Store, splitter: Splitter): Promise<DemoServer> {
    const { opaqueSetup, nameSalt } = await newSecrets();
    const stored = await store.load();
    if (stored?.isComplete) {
      const server = new DemoServer(stored, store, splitter);
      await server.#removeUnfinished();
      return server;
    }
    await store.clear();
    return new DemoServer(newData(opaqueSetup, nameSalt), store, splitter);
  }

  /** What a closed page left behind. The real server also removes these after a while. */
  async #removeUnfinished(): Promise<void> {
    const { users, files } = this.data;
    for (const user of users.values()) if (user.state === "pending") users.delete(user.id);
    for (const file of files.values()) if (!file.isReady) files.delete(file.id);
    const withPieces = await this.#store.filesWithPieces();
    await this.#store.deletePieces([...withPieces].filter((id) => !files.has(id)));
    await this.#store.save(this.data);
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
    return !this.#down.has(node);
  }

  switchNode(name: string, isUp: boolean): void {
    if (isUp) this.#down.delete(name);
    else this.#down.add(name);
    this.#changed();
    for (const listener of this.#switchListeners) listener();
  }

  /** What a node answers for one piece. */
  async pieceOn(node: string, fileId: string, chunk: number): Promise<Bytes | undefined> {
    return this.isUp(node) ? this.#store.readPiece(fileId, node, chunk) : undefined;
  }

  startSession(user: User): void {
    this.#callerId = user.id;
    this.record({ actorId: user.id, action: "login.succeeded", targetId: user.id });
  }

  endSession(): void {
    this.#callerId = undefined;
    detailsKeys.forget();
  }

  record(entry: Omit<LogEntry, "id" | "occurredAt" | "details"> & Partial<LogEntry>): void {
    const { log } = this.data;
    log.push({ id: (log.at(-1)?.id ?? 0) + 1, occurredAt: now(), details: {}, ...entry });
    if (log.length > MAX_LOG) log.shift();
    this.#isSaved = false;
  }

  async createInvite(role: User["role"], actorId: string | null) {
    const id = crypto.randomUUID();
    const token = toBase64Url(randomBytes(32));
    const expiresAt = new Date(Date.now() + INVITE_MS[role]).toISOString();
    const tokenHash = toBase64Url(await sha256(utf8(token)));
    this.data.invites.set(id, { id, tokenHash, role, createdAt: now(), expiresAt, used: false });
    this.record({ actorId, action: "invite.created", targetId: id, details: { role } });
    return { token, expiresAt };
  }

  async save(): Promise<void> {
    await this.#store.save(this.data);
    this.#isSaved = true;
  }

  /** Removes everything that the demo has stored in this browser. */
  clear(): Promise<void> {
    return this.#store.clear();
  }

  /** Has the shape of fetch, so the website's own client code can be used without changes. */
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const url = new URL(path, "http://demo.invalid");
    try {
      const method = init.method ?? "GET";
      if (method !== "GET") this.#isSaved = false;
      const reply = await this.#answer(method, url, init.body).finally(async () => {
        // Before the reply, so a reload directly after it finds the change.
        if (!this.#isSaved) await this.save();
      });
      init.signal?.throwIfAborted();
      if (reply === undefined) return new Response(null, { status: 204 });
      if (reply instanceof Uint8Array) return new Response(reply as Bytes);
      return Response.json(reply);
    } catch (error) {
      // The browser gives a site only a part of the disk.
      const isFull = error instanceof DOMException && error.name === "QuotaExceededError";
      if (isFull) return Response.json({ detail: "system_full" }, { status: 507 });
      if (!(error instanceof Refusal)) throw error;
      return Response.json({ detail: error.code }, { status: error.status });
    } finally {
      this.#changed();
    }
  }

  async #answer(method: string, url: URL, body: RequestInit["body"]): Promise<Reply> {
    const callOf = (match: RegExpExecArray): Call => ({
      ids: match.slice(1).map(decodeURIComponent),
      query: url.searchParams,
      body: typeof body === "string" ? (JSON.parse(body) as Record<string, unknown>) : {},
      bytes: body instanceof Uint8Array ? (body.slice() as Bytes) : new Uint8Array(),
    });
    for (const [routeMethod, pattern, answer] of this.#accounts.guestRoutes) {
      const match = routeMethod === method && pattern.exec(url.pathname);
      if (match) return answer(callOf(match));
    }
    const caller = this.#requireCaller();
    for (const [routeMethod, pattern, who, answer] of [...this.#accounts.routes, ...this.#routes]) {
      const match = routeMethod === method && pattern.exec(url.pathname);
      if (!match) continue;
      if (who !== "member" && caller.role !== who) throw new Refusal(403, "not_allowed");
      return answer(callOf(match), caller);
    }
    throw notFound();
  }

  #requireCaller(): User {
    const caller = this.data.users.get(this.#callerId ?? "");
    if (caller?.state !== "active") throw new Refusal(401, "login_required");
    return caller;
  }

  findUser(username: string): User | undefined {
    return [...this.data.users.values()].find((user) => user.username === username);
  }

  #name(userId: unknown): string | null {
    return this.data.users.get(String(userId))?.username ?? null;
  }

  #usedBy(ownerId?: string): number {
    return [...this.data.files.values()]
      .filter((file) => ownerId === undefined || file.ownerId === ownerId)
      .reduce((sum, file) => sum + storedSize(file), 0);
  }

  #limitOf(user: User): number {
    return user.ownLimitBytes ?? this.data.settings.userLimitBytes;
  }

  async #wait(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, WAIT_MS));
  }

  readonly #routes: Route[] = [
    ["GET", /^\/account$/, "member", async (_, user) => ({
      userId: user.id,
      ...(await this.#accounts.readDetails(user)),
      recoveryCodeSaved: user.recoveryCodeSaved !== false,
      createdAt: user.createdAt,
      usedBytes: this.#usedBy(user.id),
      limitBytes: this.#limitOf(user),
    })],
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
    ["DELETE", /^\/uploads\/([^/]+)$/, "user", async ({ ids }, user) => {
      const file = this.#openUpload(ids[0], user);
      await this.deleteFiles([file]);
      this.#recordFile("upload.cancelled", user, file);
      return undefined;
    }],

    ["GET", /^\/files$/, "user", (_, user) => this.#listFiles(user)],
    ["GET", /^\/files\/([^/]+)\/chunks\/(\d+)$/, "user", ({ ids }, user) =>
      this.#loadChunk(ids[0], Number(ids[1]), user)],
    ["DELETE", /^\/files\/([^/]+)$/, "user", async ({ ids }, user) => {
      const file = this.#ownFile(ids[0], user);
      await this.deleteFiles([file]);
      this.#recordFile("file.deleted", user, file);
      return undefined;
    }],
    ["GET", /^\/receivers\/([^/]+)$/, "user", ({ ids }) => {
      const person = this.findUser(ids[0] ?? "");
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
      const receiver = this.data.users.get(String(body["receiverId"]));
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
      [...this.data.users.values()]
        .map(({ id, username, role, state, createdAt, ownLimitBytes, madeUpDetails }) => ({
          id, username, role, state, createdAt, ownLimitBytes, usedBytes: this.#usedBy(id),
          // Only the owner's password opens these. The real server can read them.
          firstName: HIDDEN, lastName: "", email: HIDDEN, phone: HIDDEN,
          ...madeUpDetails,
          isSample: madeUpDetails !== null && role === "user",
        }))
        .sort((a, b) => a.username.localeCompare(b.username))],
    ["POST", /^\/users\/([^/]+)\/(disable|enable)$/, "admin", ({ ids }, admin) => {
      if (ids[0] === admin.id) throw new Refusal(409, "cannot_disable_yourself");
      if (ids[0] === this.data.adminId) throw new Refusal(403, "not_allowed");
      const state = ids[1] === "enable" ? "active" : "disabled";
      const user = this.data.users.get(ids[0] ?? "");
      if (!user || user.state === state) throw notFound();
      user.state = state;
      this.record({ actorId: admin.id, action: `user.${ids[1] ?? ""}d`, targetId: user.id });
      return undefined;
    }],
    ["PUT", /^\/users\/([^/]+)\/space-limit$/, "admin", ({ ids, body }, admin) => {
      const user = this.data.users.get(ids[0] ?? "");
      if (user?.role !== "user") throw notFound();
      user.ownLimitBytes = body["limitBytes"] === null ? null : Number(body["limitBytes"]);
      const details: LogEntry["details"] =
        user.ownLimitBytes === null ? { limit: "normal" } : { size: user.ownLimitBytes };
      this.record({ actorId: admin.id, action: "user.space_limit_changed", targetId: user.id, details });
      return undefined;
    }],
    ["GET", /^\/invites$/, "admin", () =>
      [...this.data.invites.values()]
        .filter(({ expiresAt }) => expiresAt > now())
        .map(({ id, role, createdAt, expiresAt, used }) => ({
          id, role, createdAt, expiresAt, used, usedBy: this.#name(id),
        }))
        .reverse()],
    ["POST", /^\/invites$/, "admin", (_, admin) => this.createInvite("user", admin.id)],
    ["POST", /^\/invites\/admin$/, "admin", (call, admin) => {
      this.#accounts.checkPassword(call, admin);
      return this.createInvite("admin", admin.id);
    }],
    ["DELETE", /^\/invites\/([^/]+)$/, "admin", ({ ids }, admin) => {
      const id = ids[0] ?? "";
      if (this.data.invites.get(id)?.used !== false) throw notFound();
      this.data.invites.delete(id);
      this.record({ actorId: admin.id, action: "invite.removed", targetId: id });
      return undefined;
    }],
    ["GET", /^\/settings$/, "admin", () => this.data.settings],
    ["PUT", /^\/settings$/, "admin", ({ body }, admin) => {
      const old = this.data.settings;
      const openSignUp = body["openSignUp"] === true;
      const userLimitBytes = Number(body["userLimitBytes"]);
      const totalLimitBytes = Number(body["totalLimitBytes"]);
      this.data.settings = { openSignUp, userLimitBytes, totalLimitBytes };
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
      open: this.data.warnings.filter(({ state }) => state === "open").sort((a, b) => b.score - a.score),
      closed: this.data.warnings.filter(({ state }) => state !== "open"),
      notEnoughActivity: [...this.data.users.values()]
        .filter(({ role, state, madeUpDetails }) => role === "user" && state === "active" && !madeUpDetails)
        .map(({ username }) => username)
        .sort(),
    })],
    ["POST", /^\/warnings\/(\d+)\/close$/, "admin", ({ ids, body }, admin) => {
      const id = Number(ids[0]);
      const state = body["state"] === "fine" ? "fine" : "handled";
      const found = this.data.warnings.find(
        (warning) => warning.id === id && warning.state === "open" && warning.score === body["score"],
      );
      if (!found) throw notFound();
      const closed = { ...found, state, closedBy: admin.username, closedAt: now() } as const;
      this.data.warnings = [closed, ...this.data.warnings.filter((warning) => warning !== found)];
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
      encryptedFolder: null,
      fileHash: "",
      keys: new Map(),
    };
    if (this.#usedBy(owner.id) + storedSize(file) > this.#limitOf(owner)) {
      throw new Refusal(413, "storage_limit_reached");
    }
    if (this.#usedBy() + storedSize(file) > this.data.settings.totalLimitBytes) {
      throw new Refusal(507, "system_full");
    }
    const uploadId = crypto.randomUUID();
    this.data.files.set(file.id, file);
    this.#uploads.set(uploadId, file.id);
    return { uploadId, fileId: file.id };
  }

  #openUpload(uploadId: string | undefined, owner: User): StoredFile {
    const file = this.data.files.get(this.#uploads.get(uploadId ?? "") ?? "");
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
    if (!this.data.files.has(file.id)) throw notFound();
    const storedOn = NODES.filter((name) => this.isUp(name));
    if (storedOn.length < NODES_TO_SAVE) throw new Refusal(503, "not_enough_nodes");
    await this.#store.savePieces(
      NODES.flatMap((name, i) => {
        const piece = pieces[i];
        return piece && storedOn.includes(name) ? [[[file.id, name, number], piece] as const] : [];
      }).map(([key, piece]) => [[...key], piece]),
    );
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
    const encryptedFolder = typeof body["encryptedFolder"] === "string" ? body["encryptedFolder"] : null;
    Object.assign(file, { encryptedDetails, encryptedFolder, fileHash, isReady: true });
    file.keys.set(owner.id, { senderId: owner.id, wrappedKey: String(body["wrappedKey"]), createdAt: now() });
    this.#recordFile("file.uploaded", owner, file);
    return undefined;
  }

  #ownFile(fileId: string | undefined, owner: User): StoredFile {
    const file = this.data.files.get(fileId ?? "");
    if (!file?.isReady || file.ownerId !== owner.id) throw notFound();
    return file;
  }

  async deleteFiles(files: StoredFile[]): Promise<void> {
    for (const { id } of files) this.data.files.delete(id);
    await this.#store.deletePieces(files.map(({ id }) => id));
  }

  #listFiles(user: User): Reply {
    return [...this.data.files.values()].reverse().flatMap((file) => {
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
        encryptedFolder: file.ownerId === user.id ? file.encryptedFolder : null,
        wrappedKey: access.wrappedKey,
        senderId: access.senderId,
        senderUsername: this.#name(access.senderId),
        senderPublicKey: this.data.users.get(access.senderId)?.publicKey,
        missingPieces: [...gaps].filter(Boolean).map((gap) => gap.split(",")),
        sharedWith:
          file.ownerId === user.id
            ? [...file.keys.keys()].filter((id) => id !== user.id).map((id) => this.#name(id)).sort()
            : [],
      }];
    });
  }

  async #loadChunk(fileId: string | undefined, number: number, user: User): Promise<Bytes> {
    const file = this.data.files.get(fileId ?? "");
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
        const piece = await this.pieceOn(name, file.id, number);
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
    const { users, files, settings, warnings, log } = this.data;
    const people = [...users.values()];
    const since = new Date(Date.now() - DAY_MS).toISOString();
    const recent = (name: string) =>
      log.filter(({ action, occurredAt }) => action === name && occurredAt > since).length;
    return {
      activeUsers: people.filter(({ state }) => state === "active").length,
      waitingUsers: people.filter(({ state }) => state === "pending").length,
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
    return this.data.log
      .map((entry) => ({
        ...entry,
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
