import { concat, randomBytes, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";
import { aesDecrypt, aesEncrypt, deriveAesKey, labelled } from "./keys";

export type RecordType = "private-key" | "known-keys" | "share-1" | "folder";

const VERSION = 1;
const NONCE_BYTES = 12;
const HEADER_BYTES = 1 + NONCE_BYTES;

/** Keep this instead of the master key when only one type of record is needed. */
export function recordKey(type: RecordType, secret: Bytes, userId: string): Promise<CryptoKey> {
  return deriveAesKey(secret, type, userId);
}

/**
 * The secret is the OPAQUE export key for share 1, and the master key for the others.
 * The key from recordKey works too.
 */
export async function encryptRecord(
  type: RecordType,
  secret: Bytes | CryptoKey,
  userId: string,
  plaintext: Bytes,
): Promise<Bytes> {
  const key = secret instanceof CryptoKey ? secret : await recordKey(type, secret, userId);
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = await aesEncrypt(key, nonce, labelled(type, userId), plaintext);
  return concat(new Uint8Array([VERSION]), nonce, ciphertext);
}

export async function decryptRecord(
  type: RecordType,
  secret: Bytes | CryptoKey,
  userId: string,
  record: Bytes,
): Promise<Bytes> {
  if (record[0] !== VERSION) throw new IntegrityError(`The ${type} record has an unknown version`);
  const key = secret instanceof CryptoKey ? secret : await recordKey(type, secret, userId);
  return aesDecrypt(
    key,
    record.slice(1, HEADER_BYTES),
    labelled(type, userId),
    record.slice(HEADER_BYTES),
    `The ${type} record is damaged, or the key is wrong`,
  );
}
