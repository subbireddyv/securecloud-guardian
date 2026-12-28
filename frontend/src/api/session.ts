import { IntegrityError } from "../crypto/errors";
import { FileDecryptor, type DecryptedFile } from "../crypto/fileDecryptor";
import { FileEncryptor } from "../crypto/fileEncryptor";
import { decryptDetails, type FileDetails } from "../crypto/fileFormat";
import { openFileKey, wrapFileKey, type FileAccess } from "../crypto/fileKey";
import { fingerprint, importPublicKey } from "../crypto/keyPair";
import { deriveAesKey } from "../crypto/keys";
import { fromBase64Url, toBase64Url } from "./encoding";
import { getBytes, getJson, postJson, putBytes, remove } from "./http";

export type Role = "admin" | "sender" | "receiver";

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
}

export interface ListedFile {
  id: string;
  createdAt: string;
  senderId: string;
  senderUsername: string;
  size: number;
  /** The nodes that lack a piece, once for each different case among the chunks. */
  missingPieces: string[][];
  /**
   * Missing if the entry was changed or was not meant for this user. The name in the
   * details is certain only after a download, which also checks the file hash.
   */
  opened?: { access: FileAccess; details: FileDetails; encryptedDetails: string };
}

export interface Receiver {
  userId: string;
  username: string;
  publicKey: CryptoKey;
  /** The two people should compare this outside the app. */
  fingerprint: string;
}

export interface UserSummary {
  id: string;
  username: string;
  role: Role;
  state: "pending" | "active" | "disabled";
  createdAt: string;
}

export interface AuditEntry {
  id: number;
  occurredAt: string;
  actorId: string | null;
  action: string;
  targetId: string | null;
  details: Record<string, string | number>;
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

/** A logged-in user. The private key lives only in this object and is lost on a refresh. */
export class Session {
  readonly userId: string;
  readonly username: string;
  readonly role: Role;
  readonly #keyPair: CryptoKeyPair;

  constructor(userId: string, username: string, role: Role, keyPair: CryptoKeyPair) {
    this.userId = userId;
    this.username = username;
    this.role = role;
    this.#keyPair = keyPair;
  }

  async logOut(): Promise<void> {
    await postJson("/logout");
  }

  async upload(
    file: Blob,
    name: string,
    onProgress?: (progress: UploadProgress) => void,
  ): Promise<string> {
    const { uploadId, fileId } = await postJson<{ uploadId: string; fileId: string }>("/uploads", {
      size: file.size,
    });
    const encryptor = await FileEncryptor.create(file, name, fileId);
    const { chunks } = encryptor;
    const piecesOn: Record<string, number> = {};
    for (let number = 0; number < chunks; number += 1) {
      const chunk = await encryptor.nextChunk();
      if (!chunk) throw new Error("The file ended too early");
      onProgress?.({ chunks, locked: number + 1, stored: number, piecesOn: { ...piecesOn } });
      const { storedOn } = await putBytes<{ storedOn: string[] }>(
        `/uploads/${uploadId}/chunks/${String(number)}`,
        chunk,
      );
      for (const node of storedOn) piecesOn[node] = (piecesOn[node] ?? 0) + 1;
      onProgress?.({ chunks, locked: number + 1, stored: number + 1, piecesOn: { ...piecesOn } });
    }
    const access = await encryptor.finish();
    const self = { senderId: this.userId, receiverId: this.userId };
    const wrappedKey = await wrapFileKey(access, self, this.#keyPair, this.#keyPair.publicKey);
    await postJson(`/uploads/${uploadId}/finish`, {
      encryptedDetails: toBase64Url(encryptor.encryptedDetails),
      fileHash: toBase64Url(access.fileHash),
      wrappedKey: toBase64Url(wrappedKey),
    });
    return fileId;
  }

  async listFiles(): Promise<ListedFile[]> {
    const entries = await getJson<FileEntry[]>("/files");
    return Promise.all(entries.map((entry) => this.#open(entry)));
  }

  async #open(entry: FileEntry): Promise<ListedFile> {
    const { id, createdAt, senderId, senderUsername, size, missingPieces } = entry;
    const { encryptedDetails } = entry;
    const listed = { id, createdAt, senderId, senderUsername, size, missingPieces };
    try {
      const access = await openFileKey(
        fromBase64Url(entry.wrappedKey),
        id,
        { senderId, receiverId: this.userId },
        // The user's own key comes from the private key, never from the server.
        senderId === this.userId
          ? this.#keyPair.publicKey
          : await importPublicKey(fromBase64Url(entry.senderPublicKey)),
        this.#keyPair,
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
      await decryptor.addChunk(await getBytes(`/files/${file.id}/chunks/${String(number)}`));
      onProgress?.(number + 1, details.chunks);
    }
    return decryptor.finish();
  }

  async deleteFile(fileId: string): Promise<void> {
    await remove(`/files/${fileId}`);
  }

  async findReceiver(username: string): Promise<Receiver> {
    const found = await getJson<{ userId: string; username: string; publicKey: string }>(
      `/receivers/${encodeURIComponent(username)}`,
    );
    const publicKey = await importPublicKey(fromBase64Url(found.publicKey));
    return {
      userId: found.userId,
      username: found.username,
      publicKey,
      fingerprint: await fingerprint(publicKey),
    };
  }

  /** Shares with the hash that opened this user's own copy, not one from the server. */
  async share(file: ListedFile, receiver: Receiver): Promise<void> {
    const { access } = this.#requireOpened(file);
    const parties = { senderId: this.userId, receiverId: receiver.userId };
    const wrappedKey = await wrapFileKey(access, parties, this.#keyPair, receiver.publicKey);
    await postJson(`/files/${file.id}/shares`, {
      receiverId: receiver.userId,
      wrappedKey: toBase64Url(wrappedKey),
    });
  }

  #requireOpened(file: ListedFile): NonNullable<ListedFile["opened"]> {
    if (!file.opened) throw new IntegrityError("This file cannot be opened");
    return file.opened;
  }

  async listShares(
    fileId: string,
  ): Promise<{ userId: string; username: string; createdAt: string }[]> {
    return getJson(`/files/${fileId}/shares`);
  }

  async removeShare(fileId: string, userId: string): Promise<void> {
    await remove(`/files/${fileId}/shares/${userId}`);
  }

  async createInvite(role: Role): Promise<{ token: string; expiresAt: string }> {
    return postJson("/invites", { role });
  }

  async listUsers(): Promise<UserSummary[]> {
    return getJson("/users");
  }

  async disableUser(userId: string): Promise<void> {
    await postJson(`/users/${userId}/disable`);
  }

  /** The newest entries first. Pass the last ID to get the next page. */
  async readAuditLog(before?: number): Promise<AuditEntry[]> {
    return getJson(before === undefined ? "/audit" : `/audit?before=${String(before)}`);
  }
}
