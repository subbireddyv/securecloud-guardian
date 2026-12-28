import { concat, hex, sha256, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";

const P256 = { name: "ECDH", namedCurve: "P-256" };
const FINGERPRINT_BYTES = 20;

export interface NewKeyPair {
  keyPair: CryptoKeyPair;
  /** PKCS#8. Encrypt it at once and do not keep it. */
  privateKeyBytes: Bytes;
}

export async function createKeyPair(): Promise<NewKeyPair> {
  const extractable = await crypto.subtle.generateKey(P256, true, ["deriveBits"]);
  const privateKeyBytes = new Uint8Array(
    await crypto.subtle.exportKey("pkcs8", extractable.privateKey),
  );
  return { keyPair: await importKeyPair(privateKeyBytes), privateKeyBytes };
}

/** Takes the public key from the private key, so the server cannot supply a different one. */
export async function importKeyPair(privateKeyBytes: Bytes): Promise<CryptoKeyPair> {
  const { subtle } = crypto;
  const extractable = await subtle.importKey("pkcs8", privateKeyBytes, P256, true, ["deriveBits"]);
  const { kty, crv, x, y } = await subtle.exportKey("jwk", extractable);
  return {
    privateKey: await subtle.importKey("pkcs8", privateKeyBytes, P256, false, ["deriveBits"]),
    publicKey: await subtle.importKey("jwk", { kty, crv, x, y } as JsonWebKey, P256, true, []),
  };
}

export async function exportPublicKey(publicKey: CryptoKey): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.exportKey("raw", publicKey));
}

export async function importPublicKey(bytes: Bytes): Promise<CryptoKey> {
  // Only the uncompressed form is allowed, so one key always has one fingerprint.
  if (bytes.length !== 65 || bytes[0] !== 4) {
    throw new IntegrityError("The public key is not valid");
  }
  try {
    return await crypto.subtle.importKey("raw", concat(bytes), P256, true, []);
  } catch (cause) {
    throw new IntegrityError("The public key is not valid", { cause });
  }
}

export async function fingerprint(publicKey: CryptoKey): Promise<string> {
  const hash = await sha256(await exportPublicKey(publicKey));
  return hex(hash.subarray(0, FINGERPRINT_BYTES));
}
