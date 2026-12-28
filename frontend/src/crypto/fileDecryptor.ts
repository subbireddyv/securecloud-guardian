import { isEqual, sha256, type Bytes } from "./bytes";
import { IntegrityError, UnreadableError } from "./errors";
import { CHUNK_SIZE, decryptChunk, decryptDetails, hashFile, type FileDetails } from "./fileFormat";
import type { FileAccess } from "./fileKey";
import { deriveAesKey } from "./keys";

export interface DecryptedFile {
  details: FileDetails;
  /** Has no type on purpose. The type in the details was chosen by the sender. */
  content: Blob;
}

/** Edge sometimes loses a very large Blob. Saving it would then fail without any message. */
async function checkReadable(content: Blob): Promise<void> {
  try {
    for (let start = 0; start < content.size; start += CHUNK_SIZE) {
      await content.slice(start, start + CHUNK_SIZE).arrayBuffer();
    }
  } catch (cause) {
    throw new UnreadableError("The browser cannot read the unlocked file", { cause });
  }
}

/** Decrypts chunks in order. No content is available until finish() has checked everything. */
export class FileDecryptor {
  readonly #access: FileAccess;
  readonly #contentKey: CryptoKey;
  readonly #encryptedDetails: Bytes;
  readonly #details: FileDetails;
  // Blobs, so the browser can move large files out of the page's memory.
  readonly #plaintext: Blob[] = [];
  readonly #chunkHashes: Bytes[] = [];
  #nextIndex = 0;

  private constructor(
    access: FileAccess,
    contentKey: CryptoKey,
    encryptedDetails: Bytes,
    details: FileDetails,
  ) {
    this.#access = access;
    this.#contentKey = contentKey;
    this.#encryptedDetails = encryptedDetails;
    this.#details = details;
  }

  static async create(access: FileAccess, encryptedDetails: Bytes): Promise<FileDecryptor> {
    const { fileKey, fileId } = access;
    // A copy, so the bytes that are hashed later are the bytes that were decrypted.
    const ownDetails = encryptedDetails.slice();
    const detailsKey = await deriveAesKey(fileKey, "file-details", fileId);
    const details = await decryptDetails(detailsKey, fileId, ownDetails);
    const contentKey = await deriveAesKey(fileKey, "file-content", fileId);
    return new FileDecryptor(access, contentKey, ownDetails, details);
  }

  async addChunk(encrypted: Bytes): Promise<void> {
    const index = this.#nextIndex;
    const total = this.#details.chunks;
    if (index >= total) throw new IntegrityError("The file has too many chunks");
    // Moves on even if this chunk fails, so a failed file can never be finished.
    this.#nextIndex += 1;

    const own = encrypted.slice();
    const plaintext = await decryptChunk(this.#contentKey, this.#access.fileId, index, total, own);
    this.#chunkHashes[index] = await sha256(own);
    this.#plaintext[index] = new Blob([plaintext]);
  }

  async finish(): Promise<DecryptedFile> {
    for (let index = 0; index < this.#details.chunks; index += 1) {
      if (!this.#plaintext[index]) throw new IntegrityError("The file has missing or bad chunks");
    }
    const received = await hashFile(
      this.#access.fileId,
      this.#encryptedDetails,
      this.#chunkHashes,
    );
    if (!isEqual(received, this.#access.fileHash)) {
      throw new IntegrityError("The content is not what the sender shared");
    }
    const content = new Blob(this.#plaintext);
    if (content.size !== this.#details.size) {
      throw new IntegrityError("The file size does not match its details");
    }
    await checkReadable(content);
    return { details: this.#details, content };
  }
}
