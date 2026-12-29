import { IntegrityError } from "../crypto/errors";
import { FileDecryptor, type DecryptedFile } from "../crypto/fileDecryptor";
import { FileEncryptor } from "../crypto/fileEncryptor";
import { decryptDetails, type FileDetails } from "../crypto/fileFormat";
import { decryptFolder, encryptFolder } from "../crypto/folder";
import { openFileKey, wrapFileKey, type FileAccess } from "../crypto/fileKey";
import { exportPublicKey, fingerprint, importPublicKey } from "../crypto/keyPair";
import { deriveAesKey } from "../crypto/keys";
import { AdminApi } from "./admin";
import { fromBase64Url, toBase64Url } from "./encoding";
import { ApiError, getBytes, getJson, postJson, putBytes, putJson, remove } from "./http";
import { KnownKeys, type PersonKey } from "./knownKeys";

export type Role = "admin" | "user";

interface FileEntry {
  id: string;
  size: number;
  chunks: number;
  createdAt: string;
  encryptedDetails: string;
  fileHash: string;
  wrappedKey: string;
  senderId: string;
  senderUsername: string;
  senderPublicKey: string;
  missingPieces: string[][];
  sharedWith: string[];
  encryptedFolder: string | null;
}

export interface ListedFile {
  id: string;
  createdAt: string;
  sender: PersonKey;
  size: number;
  /** The nodes that lack a piece, once for each different case among the chunks. */
  missingPieces: string[][];
  /** The other people with access. Empty for a file of somebody else. */
  sharedWith: string[];
  /**
   * Missing if the entry was changed or was not meant for this user. The name in the
   * details is certain only after a download, which also checks the file hash.
   */
  opened?: { access: FileAccess; details: FileDetails; encryptedDetails: string };
  /** The names from the top folder down. Empty for a file outside of any folder. */
  folder: string[];
  /** True if the folder was damaged or changed. The file is then shown outside of any folder. */
  folderLost: boolean;
}

export interface Share {
  userId: string;
  username: string;
  createdAt: string;
}

export interface Account {
  userId: string;
  /** The next four are null until the owner of an older account adds them. */
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  /** False if the person skipped the recovery code. */
  recoveryCodeSaved: boolean;
  createdAt: string;
  usedBytes: number;
  limitBytes: number;
}

export type Progress = (doneChunks: number, totalChunks: number) => void;

export interface UploadProgress {
  chunks: number;
  /** Chunks that this browser has encrypted. */
  locked: number;
  /** Chunks that the server has split and stored. */
  stored: number;
  /** Pieces that each node has confirmed. */
  piecesOn: Readonly<Record<string, number>>;
}

interface SessionInfo {
  userId: string;
  username: string;
  role: Role;
  sessionSeconds: number;
}

interface SessionKeys {
  keyPair: CryptoKeyPair;
  knownKeysKey: CryptoKey;
  folderKey: CryptoKey;
}

/** For the two people to compare outside the app. */
export function fingerprintOf({ publicKey }: PersonKey): Promise<string> {
  return importPublicKey(fromBase64Url(publicKey)).then(fingerprint);
}

/** A logged-in user. The keys live only in this object and are lost on a refresh. */
export class Session {
  readonly userId: string;
  readonly username: string;
  readonly role: Role;
  /** The server ends the session at this time. In milliseconds, as from Date.now(). */
  readonly endsAt: number;
  readonly knownKeys: KnownKeys;
  readonly admin: AdminApi;
  readonly #closed = new AbortController();
  readonly #openUploads = new Set<string>();
  #keyPair: CryptoKeyPair | undefined;
  #folderKey: CryptoKey | undefined;
  /** Entries that were opened before. Without this, every refresh would open all files again. */
  #known = new Map<string, { entry: string; file: ListedFile }>();

  constructor({ userId, username, role, sessionSeconds }: SessionInfo, keys: SessionKeys) {
    this.userId = userId;
    this.username = username;
    this.role = role;
    this.endsAt = Date.now() + sessionSeconds * 1000;
    this.#keyPair = keys.keyPair;
    this.#folderKey = keys.folderKey;
    this.knownKeys = new KnownKeys(userId, keys.knownKeysKey, this.closed);
    this.admin = new AdminApi(this.closed);
  }

  /** Aborted when the session is closed. */
  get closed(): AbortSignal {
    return this.#closed.signal;
  }

  /** Stops every request and forgets the keys. The session cannot be used again. */
  close(): void {
    this.#closed.abort();
    this.#keyPair = undefined;
    this.#folderKey = undefined;
    this.#known.clear();
  }

  #requireKeyPair(): CryptoKeyPair {
    this.closed.throwIfAborted();
    if (!this.#keyPair) throw new Error("The session is closed");
    return this.#keyPair;
  }

  /** Closes the session here even if the server does not answer. */
  async logOut(): Promise<void> {
    this.close();
    await postJson("/logout");
  }

  account(): Promise<Account> {
    return getJson("/account", this.closed);
  }

  changeName(firstName: string, lastName: string): Promise<void> {
    return putJson("/account/name", { firstName, lastName }, this.closed);
  }

  /** This user's own key, for the page where they read their fingerprint to somebody. */
  async ownKey(): Promise<PersonKey> {
    const { userId, username } = this;
    const publicKey = toBase64Url(await exportPublicKey(this.#requireKeyPair().publicKey));
    return { userId, username, publicKey };
  }

  /** If this fails or is stopped, the server removes the upload and frees its space. */
  async upload(
    file: Blob,
    name: string,
    onProgress?: (progress: UploadProgress) => void,
    stop?: AbortSignal,
    folder: string[] = [],
  ): Promise<string> {
    const signal = AbortSignal.any([this.closed, ...(stop ? [stop] : [])]);
    signal.throwIfAborted();
    // Without the signal. If this request were cut off, nobody would know the ID to remove.
    const { uploadId, fileId } = await postJson<{ uploadId: string; fileId: string }>("/uploads", {
      size: file.size,
    });
    const path = `/uploads/${uploadId}`;
    this.#openUploads.add(path);
    try {
      await this.#sendFile(file, name, folder, path, fileId, signal, onProgress);
    } catch (error) {
      if (!(await this.#cancelUpload(path))) throw error;
    } finally {
      this.#openUploads.delete(path);
    }
    return fileId;
  }

  /** For the moment when the page is closed. The browser still sends these requests. */
  abandonUploads(): void {
    for (const path of this.#openUploads) void this.#cancelUpload(path);
  }

  /** Returns true if the file was already saved, for example if only the last reply was lost. */
  async #cancelUpload(path: string): Promise<boolean> {
    try {
      await remove(path, { keepalive: true });
    } catch (error) {
      return error instanceof ApiError && error.code === "upload_finished";
    }
    return false;
  }

  async #sendFile(
    file: Blob,
    name: string,
    folder: string[],
    path: string,
    fileId: string,
    signal: AbortSignal,
    onProgress?: (progress: UploadProgress) => void,
  ): Promise<void> {
    const encryptor = await FileEncryptor.create(file, name, fileId);
    const { chunks } = encryptor;
    const piecesOn: Record<string, number> = {};
    for (let number = 0; number < chunks; number += 1) {
      signal.throwIfAborted();
      const chunk = await encryptor.nextChunk();
      if (!chunk) throw new Error("The file ended too early");
      onProgress?.({ chunks, locked: number + 1, stored: number, piecesOn: { ...piecesOn } });
      const { storedOn } = await putBytes<{ storedOn: string[] }>(
        `${path}/chunks/${String(number)}`,
        chunk,
        signal,
      );
      for (const node of storedOn) piecesOn[node] = (piecesOn[node] ?? 0) + 1;
      onProgress?.({ chunks, locked: number + 1, stored: number + 1, piecesOn: { ...piecesOn } });
    }
    const access = await encryptor.finish();
    const self = { senderId: this.userId, receiverId: this.userId };
    const keyPair = this.#requireKeyPair();
    const wrappedKey = await wrapFileKey(access, self, keyPair, keyPair.publicKey);
    const body = {
      encryptedDetails: toBase64Url(encryptor.encryptedDetails),
      fileHash: toBase64Url(access.fileHash),
      wrappedKey: toBase64Url(wrappedKey),
      ...(folder.length > 0 && { encryptedFolder: await this.#lockFolder(fileId, folder) }),
    };
    await postJson(`${path}/finish`, body, signal);
  }

  async listFiles(): Promise<ListedFile[]> {
    const entries = await getJson<FileEntry[]>("/files", this.closed);
    const known = this.#known;
    this.#known = new Map();
    return Promise.all(
      entries.map(async (entry) => {
        const text = JSON.stringify(entry);
        const before = known.get(entry.id);
        const file = before?.entry === text ? before.file : await this.#open(entry);
        if (!this.closed.aborted) this.#known.set(entry.id, { entry: text, file });
        return file;
      }),
    );
  }

  async #lockFolder(fileId: string, folder: string[]): Promise<string> {
    if (!this.#folderKey) throw new Error("The session is closed");
    return toBase64Url(await encryptFolder(this.#folderKey, fileId, folder));
  }

  async #openFolder({ id, encryptedFolder }: FileEntry): Promise<Pick<ListedFile, "folder" | "folderLost">> {
    if (!encryptedFolder || !this.#folderKey) return { folder: [], folderLost: false };
    try {
      const folder = await decryptFolder(this.#folderKey, id, fromBase64Url(encryptedFolder));
      return { folder, folderLost: false };
    } catch (error) {
      if (error instanceof IntegrityError) return { folder: [], folderLost: true };
      throw error;
    }
  }

  async #open(entry: FileEntry): Promise<ListedFile> {
    const { id, createdAt, senderId, size, missingPieces, sharedWith, encryptedDetails } = entry;
    const sender = {
      userId: senderId,
      username: entry.senderUsername,
      publicKey: entry.senderPublicKey,
    };
    const place = await this.#openFolder(entry);
    const listed = { id, createdAt, sender, size, missingPieces, sharedWith, ...place };
    const keyPair = this.#requireKeyPair();
    try {
      const access = await openFileKey(
        fromBase64Url(entry.wrappedKey),
        id,
        { senderId, receiverId: this.userId },
        // The user's own key comes from the private key, never from the server.
        senderId === this.userId
          ? keyPair.publicKey
          : await importPublicKey(fromBase64Url(entry.senderPublicKey)),
        keyPair,
        fromBase64Url(entry.fileHash),
      );
      const detailsKey = await deriveAesKey(access.fileKey, "file-details", id);
      const details = await decryptDetails(detailsKey, id, fromBase64Url(encryptedDetails));
      return { ...listed, opened: { access, details, encryptedDetails } };
    } catch (error) {
      if (error instanceof IntegrityError) return listed;
      throw error;
    }
  }

  async download(file: ListedFile, onProgress?: Progress): Promise<DecryptedFile> {
    const { access, details, encryptedDetails } = this.#requireOpened(file);
    const decryptor = await FileDecryptor.create(access, fromBase64Url(encryptedDetails));
    for (let number = 0; number < details.chunks; number += 1) {
      const path = `/files/${file.id}/chunks/${String(number)}`;
      await decryptor.addChunk(await getBytes(path, this.closed));
      onProgress?.(number + 1, details.chunks);
    }
    const decrypted = await decryptor.finish();
    this.closed.throwIfAborted();
    return decrypted;
  }

  deleteFile(fileId: string): Promise<void> {
    return remove(`/files/${fileId}`, { signal: this.closed });
  }

  /** Finds one person by their exact username. There is no way to list users. */
  findPerson(username: string): Promise<PersonKey> {
    return getJson(`/receivers/${encodeURIComponent(username)}`, this.closed);
  }

  /**
   * Shares with the hash that opened this user's own copy, not one from the server.
   * Stops with a KeyChangedError if the person's key is not the one seen before.
   */
  async share(file: ListedFile, person: PersonKey): Promise<void> {
    const { access } = this.#requireOpened(file);
    await this.knownKeys.remember(person);
    const parties = { senderId: this.userId, receiverId: person.userId };
    const publicKey = await importPublicKey(fromBase64Url(person.publicKey));
    const wrappedKey = await wrapFileKey(access, parties, this.#requireKeyPair(), publicKey);
    await postJson(
      `/files/${file.id}/shares`,
      { receiverId: person.userId, wrappedKey: toBase64Url(wrappedKey) },
      this.closed,
    );
  }

  #requireOpened(file: ListedFile): NonNullable<ListedFile["opened"]> {
    if (!file.opened) throw new IntegrityError("This file cannot be opened");
    return file.opened;
  }

  listShares(fileId: string): Promise<Share[]> {
    return getJson(`/files/${fileId}/shares`, this.closed);
  }

  removeShare(fileId: string, userId: string): Promise<void> {
    return remove(`/files/${fileId}/shares/${userId}`, { signal: this.closed });
  }
}
