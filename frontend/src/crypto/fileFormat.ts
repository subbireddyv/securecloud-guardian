/**
 * The byte format in docs/design.md. The nonces here are fixed, so encrypting twice
 * with one file key is unsafe. Use FileEncryptor, which prevents that.
 */
import { concat, sha256, uint32, utf8, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";
import { aesDecrypt, aesEncrypt, labelled } from "./keys";

export const CHUNK_SIZE = 4 * 1024 * 1024;
export const MAX_UPLOAD_SIZE = 400 * 1024 * 1024;
/** Files from before the upload limit was lowered can still be opened. */
export const MAX_FILE_SIZE = 512 * 1024 * 1024;
const DETAILS_BLOCK = 256;
const DETAILS_NONCE = new Uint8Array(12);

export interface FileDetails {
  name: string;
  type: string;
  size: number;
  chunks: number;
}

export function chunkCount(size: number): number {
  return Math.max(1, Math.ceil(size / CHUNK_SIZE));
}

function chunkNonce(index: number): Bytes {
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setBigUint64(4, BigInt(index));
  return nonce;
}

function chunkData(fileId: string, index: number, total: number): Bytes {
  return concat(labelled("chunk", fileId), uint32(index), uint32(total));
}

export function encryptChunk(
  contentKey: CryptoKey,
  fileId: string,
  index: number,
  total: number,
  plaintext: Bytes,
): Promise<Bytes> {
  return aesEncrypt(contentKey, chunkNonce(index), chunkData(fileId, index, total), plaintext);
}

export function decryptChunk(
  contentKey: CryptoKey,
  fileId: string,
  index: number,
  total: number,
  ciphertext: Bytes,
): Promise<Bytes> {
  return aesDecrypt(
    contentKey,
    chunkNonce(index),
    chunkData(fileId, index, total),
    ciphertext,
    `Chunk ${String(index)} is damaged or does not belong here`,
  );
}

export function encodeDetails(details: FileDetails): Bytes {
  const { name, type, size, chunks } = details;
  const json = utf8(JSON.stringify({ name, type, size, chunks }));
  const padded = new Uint8Array(Math.ceil(json.length / DETAILS_BLOCK) * DETAILS_BLOCK);
  padded.fill(0x20);
  padded.set(json);
  return padded;
}

function decodeDetails(bytes: Bytes): FileDetails {
  let value: Partial<Record<keyof FileDetails, unknown>> | null;
  try {
    value = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as typeof value;
  } catch (cause) {
    throw new IntegrityError("The file details cannot be read", { cause });
  }
  const { name, type, size, chunks } = value ?? {};
  if (
    typeof name !== "string" ||
    typeof type !== "string" ||
    typeof size !== "number" ||
    !Number.isInteger(size) ||
    size < 0 ||
    size > MAX_FILE_SIZE ||
    chunks !== chunkCount(size)
  ) {
    throw new IntegrityError("The file details are not valid");
  }
  return { name, type, size, chunks };
}

export function encryptDetails(
  detailsKey: CryptoKey,
  fileId: string,
  details: FileDetails,
): Promise<Bytes> {
  const additionalData = labelled("file-details", fileId);
  return aesEncrypt(detailsKey, DETAILS_NONCE, additionalData, encodeDetails(details));
}

export async function decryptDetails(
  detailsKey: CryptoKey,
  fileId: string,
  ciphertext: Bytes,
): Promise<FileDetails> {
  const additionalData = labelled("file-details", fileId);
  const failure = "The file details are damaged or belong to another file";
  return decodeDetails(
    await aesDecrypt(detailsKey, DETAILS_NONCE, additionalData, ciphertext, failure),
  );
}

export async function hashFile(
  fileId: string,
  encryptedDetails: Bytes,
  chunkHashes: Bytes[],
): Promise<Bytes> {
  return sha256(
    concat(
      labelled("file-hash", fileId),
      await sha256(encryptedDetails),
      uint32(chunkHashes.length),
      ...chunkHashes,
    ),
  );
}
