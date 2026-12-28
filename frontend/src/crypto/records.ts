import { concat, randomBytes, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";
import { aesDecrypt, aesEncrypt, deriveAesKey, labelled } from "./keys";

export type RecordType = "private-key" | "known-keys" | "share-1";

const VERSION = 1;
const NONCE_BYTES = 12;
const HEADER_BYTES = 1 + NONCE_BYTES;

/** The secret is the OPAQUE export key for share 1, and the master key for the others. */
export async function encryptRecord(
  type: RecordType,
  secret: Bytes,
  userId: string,
  plaintext: Bytes,
): Promise<Bytes> {
  const key = await deriveAesKey(secret, type, userId);
  const nonce = randomBytes(NONCE_BYTES);
  const ciphertext = await aesEncrypt(key, nonce, labelled(type, userId), plaintext);
  return concat(new Uint8Array([VERSION]), nonce, ciphertext);
}

export async function decryptRecord(
  type: RecordType,
  secret: Bytes,
  userId: string,
  record: Bytes,
): Promise<Bytes> {
  if (record[0] !== VERSION) throw new IntegrityError(`The ${type} record has an unknown version`);
  const key = await deriveAesKey(secret, type, userId);
  return aesDecrypt(
    key,
    record.slice(1, HEADER_BYTES),
    labelled(type, userId),
    record.slice(HEADER_BYTES),
    `The ${type} record is damaged, or the key is wrong`,
  );
}
