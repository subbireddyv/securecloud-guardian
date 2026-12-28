import { utf8 } from "../crypto/bytes";
import { KeyChangedError } from "../crypto/errors";
import { decryptRecord, encryptRecord } from "../crypto/records";
import { fromBase64Url, toBase64Url } from "./encoding";
import { ApiError, getJson, putJson } from "./http";

/** The public key of somebody, as the server gave it. */
export interface PersonKey {
  userId: string;
  username: string;
  /** Base64url of the uncompressed key. */
  publicKey: string;
}

interface KnownKey extends PersonKey {
  firstSeen: string;
  /** True after the user compared the fingerprint with the person. */
  confirmed: boolean;
}

export type KnownList = ReadonlyMap<string, KnownKey>;

export type KeyState = "not-checked" | "checked" | "changed";

const isSameKey = (a: PersonKey, b: PersonKey) =>
  a.userId === b.userId && a.publicKey === b.publicKey;

/**
 * Looks the person up by username. The server could otherwise hide a changed key behind a
 * new user ID.
 */
export function keyState(list: KnownList, person: PersonKey): KeyState {
  const known = list.get(person.username);
  if (!known) return "not-checked";
  if (!isSameKey(known, person)) return "changed";
  return known.confirmed ? "checked" : "not-checked";
}

const TRIES = 5;

/** The list of other people's keys. The server stores it, but only this user can read it. */
export class KnownKeys {
  readonly #userId: string;
  readonly #signal: AbortSignal;
  #key: CryptoKey | undefined;

  constructor(userId: string, key: CryptoKey, signal: AbortSignal) {
    this.#userId = userId;
    this.#key = key;
    this.#signal = signal;
    signal.addEventListener("abort", () => {
      this.#key = undefined;
    });
  }

  #requireKey(): CryptoKey {
    this.#signal.throwIfAborted();
    if (!this.#key) throw new Error("The session is closed");
    return this.#key;
  }

  async #read(): Promise<{ version: number; list: Map<string, KnownKey> }> {
    const { version, record } = await getJson<{ version: number; record: string | null }>(
      "/known-keys",
      this.#signal,
    );
    if (record === null) return { version, list: new Map() };
    const bytes = await decryptRecord(
      "known-keys",
      this.#requireKey(),
      this.#userId,
      fromBase64Url(record),
    );
    const entries = JSON.parse(new TextDecoder().decode(bytes)) as KnownKey[];
    return { version, list: new Map(entries.map((entry) => [entry.username, entry])) };
  }

  async load(): Promise<KnownList> {
    return (await this.#read()).list;
  }

  /**
   * Adds a key, or marks it as compared. A key that differs from the known one is refused,
   * unless the user has compared it and "replaces" is the old key that they were shown.
   */
  async remember(
    person: PersonKey,
    { confirmed = false, replaces }: { confirmed?: boolean; replaces?: string | undefined } = {},
  ): Promise<KnownList> {
    for (let attempt = 1; ; attempt += 1) {
      const { version, list } = await this.#read();
      const known = list.get(person.username);
      const same = known && isSameKey(known, person);
      if (known && !same && !(confirmed && known.publicKey === replaces)) {
        throw new KeyChangedError("This key is not the one that was seen before");
      }
      if (same && (known.confirmed || !confirmed)) return list;
      const { userId, username, publicKey } = person;
      const firstSeen = same ? known.firstSeen : new Date().toISOString();
      list.set(username, { userId, username, publicKey, firstSeen, confirmed });
      const record = await encryptRecord(
        "known-keys",
        this.#requireKey(),
        this.#userId,
        utf8(JSON.stringify([...list.values()])),
      );
      try {
        await putJson("/known-keys", { version, record: toBase64Url(record) }, this.#signal);
        return list;
      } catch (error) {
        // Another tab saved the list first. Its version is read and changed instead.
        const changed = error instanceof ApiError && error.code === "known_keys_changed";
        if (!changed || attempt === TRIES) throw error;
      }
    }
  }
}
