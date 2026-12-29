import { fromBase64Url, toBase64Url } from "../../src/api/encoding";
import { concat, randomBytes, utf8, type Bytes } from "../../src/crypto/bytes";
import { aesDecrypt, aesEncrypt, deriveAesKey, labelled } from "../../src/crypto/keys";
import type { Details } from "./state";

const LABEL = "demo-user-details";
const NONCE_BYTES = 12;
/** Every record has the same length, so it does not show how long a name is. */
const PLAIN_BYTES = 2048;

/**
 * The real server can read these details. The demo cannot trust the place where it stores
 * them, so it locks them with a key from the user's master key. replace/masterKey.ts hands
 * the master key over at the moments when the page has it.
 */
export class DetailsKeys {
  #new: Bytes | undefined;
  #open: { userId: string; key: Promise<CryptoKey> } | undefined;

  created(masterKey: Bytes): void {
    this.#new = masterKey;
  }

  unlocked(userId: string, masterKey: Bytes): void {
    this.#open = { userId, key: deriveAesKey(masterKey, LABEL, userId) };
  }

  /** For the account that is being made. It works once. */
  async lockNew(userId: string, details: Details): Promise<string> {
    if (!this.#new) throw new Error("There is no new master key");
    const key = await deriveAesKey(this.#new, LABEL, userId);
    this.#new = undefined;
    return lock(key, userId, details);
  }

  async lock(userId: string, details: Details): Promise<string> {
    return lock(await this.#keyOf(userId), userId, details);
  }

  async open(userId: string, record: string): Promise<Details> {
    const bytes = fromBase64Url(record);
    const plaintext = await aesDecrypt(
      await this.#keyOf(userId),
      bytes.slice(0, NONCE_BYTES),
      labelled(LABEL, userId),
      bytes.slice(NONCE_BYTES),
      "The details are damaged",
    );
    return JSON.parse(new TextDecoder().decode(plaintext)) as Details;
  }

  forget(): void {
    this.#open = undefined;
  }

  #keyOf(userId: string): Promise<CryptoKey> {
    if (this.#open?.userId !== userId) throw new Error("The details of this user are locked");
    return this.#open.key;
  }
}

async function lock(key: CryptoKey, userId: string, details: Details): Promise<string> {
  const plaintext = new Uint8Array(PLAIN_BYTES).fill(0x20);
  plaintext.set(utf8(JSON.stringify(details)));
  const nonce = randomBytes(NONCE_BYTES);
  return toBase64Url(concat(nonce, await aesEncrypt(key, nonce, labelled(LABEL, userId), plaintext)));
}

export const detailsKeys = new DetailsKeys();
