import { randomBytes, sha256, type Bytes } from "./bytes";
import {
  CHUNK_SIZE,
  chunkCount,
  encryptChunk,
  encryptDetails,
  hashFile,
  MAX_UPLOAD_SIZE,
} from "./fileFormat";
import type { FileAccess } from "./fileKey";
import { deriveAesKey } from "./keys";

/**
 * Encrypts one file with a new key. Each chunk is encrypted once and cannot be asked
 * for again, so keep the returned bytes until the server has them.
 */
export class FileEncryptor {
  readonly #file: Blob;
  readonly #fileId: string;
  readonly #fileKey: Bytes;
  readonly #contentKey: CryptoKey;
  readonly #chunkHashes: Bytes[] = [];
  #nextIndex = 0;

  readonly encryptedDetails: Bytes;
  readonly chunks: number;

  private constructor(
    file: Blob,
    fileId: string,
    fileKey: Bytes,
    contentKey: CryptoKey,
    encryptedDetails: Bytes,
  ) {
    this.#file = file;
    this.#fileId = fileId;
    this.#fileKey = fileKey;
    this.#contentKey = contentKey;
    this.encryptedDetails = encryptedDetails;
    this.chunks = chunkCount(file.size);
  }

  static async create(file: Blob, name: string, fileId: string): Promise<FileEncryptor> {
    if (file.size > MAX_UPLOAD_SIZE) throw new RangeError("The file is larger than 400 MiB");
    const fileKey = randomBytes(32);
    const contentKey = await deriveAesKey(fileKey, "file-content", fileId);
    const detailsKey = await deriveAesKey(fileKey, "file-details", fileId);
    const encryptedDetails = await encryptDetails(detailsKey, fileId, {
      name,
      type: file.type,
      size: file.size,
      chunks: chunkCount(file.size),
    });
    return new FileEncryptor(file, fileId, fileKey, contentKey, encryptedDetails);
  }

  /** Returns the next encrypted chunk, or undefined after the last one. */
  async nextChunk(): Promise<Bytes | undefined> {
    // Taken before any await, so two calls at once can never share a nonce.
    const index = this.#nextIndex;
    if (index >= this.chunks) return undefined;
    this.#nextIndex += 1;

    const start = index * CHUNK_SIZE;
    const plaintext = new Uint8Array(
      await this.#file.slice(start, start + CHUNK_SIZE).arrayBuffer(),
    );
    const encrypted = await encryptChunk(
      this.#contentKey,
      this.#fileId,
      index,
      this.chunks,
      plaintext,
    );
    this.#chunkHashes[index] = await sha256(encrypted);
    return encrypted;
  }

  async finish(): Promise<FileAccess> {
    for (let index = 0; index < this.chunks; index += 1) {
      if (!this.#chunkHashes[index]) throw new Error("Not every chunk has been encrypted");
    }
    return {
      fileId: this.#fileId,
      fileKey: this.#fileKey,
      fileHash: await hashFile(this.#fileId, this.encryptedDetails, this.#chunkHashes),
    };
  }
}
