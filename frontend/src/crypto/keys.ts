import { concat, utf8, uuidBytes, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";

/** Joins a label and an ID, so a value made for one purpose never fits another. */
export function labelled(label: string, id: string): Bytes {
  return concat(utf8(`scg/v1/${label}`), uuidBytes(id));
}

/** HKDF-SHA256 with an empty salt and 32 bytes of output. */
export async function hkdf(input: Bytes, info: Bytes): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", input, "HKDF", false, ["deriveBits"]);
  const params = { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info };
  return new Uint8Array(await crypto.subtle.deriveBits(params, key, 256));
}

export async function deriveAesKey(input: Bytes, label: string, id: string): Promise<CryptoKey> {
  const key = await hkdf(input, labelled(label, id));
  return crypto.subtle.importKey("raw", key, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function aesEncrypt(
  key: CryptoKey,
  nonce: Bytes,
  additionalData: Bytes,
  plaintext: Bytes,
): Promise<Bytes> {
  const params = { name: "AES-GCM", iv: nonce, additionalData, tagLength: 128 };
  return new Uint8Array(await crypto.subtle.encrypt(params, key, plaintext));
}

export async function aesDecrypt(
  key: CryptoKey,
  nonce: Bytes,
  additionalData: Bytes,
  ciphertext: Bytes,
  failure: string,
): Promise<Bytes> {
  const params = { name: "AES-GCM", iv: nonce, additionalData, tagLength: 128 };
  try {
    return new Uint8Array(await crypto.subtle.decrypt(params, key, ciphertext));
  } catch (cause) {
    throw new IntegrityError(failure, { cause });
  }
}
