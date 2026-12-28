import { combine, split } from "shamir-secret-sharing";

import { concat, randomBytes, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";
import { importKeyPair } from "./keyPair";
import { hkdf, labelled } from "./keys";
import { decryptRecord } from "./records";

export interface MasterKeyShares {
  /** Encrypt with the OPAQUE export key before it leaves the browser. */
  share1: Bytes;
  /** Held by the server. */
  share2: Bytes;
  /** Becomes the recovery code. Never sent. */
  share3: Bytes;
}

export function createMasterKey(): Bytes {
  return randomBytes(32);
}

export async function splitMasterKey(masterKey: Bytes): Promise<MasterKeyShares> {
  const [share1, share2, share3] = await split(masterKey, 3, 2);
  if (!share1 || !share2 || !share3) throw new Error("The master key was not split");
  return { share1: concat(share1), share2: concat(share2), share3: concat(share3) };
}

/**
 * Joins two shares and opens the private key. Shamir returns a wrong key for a wrong
 * share without an error, so the master key is given out only after the private key opens.
 */
export async function unlockAccount(
  shares: Bytes[],
  userId: string,
  encryptedPrivateKey: Bytes,
): Promise<{ masterKey: Bytes; keyPair: CryptoKeyPair }> {
  let masterKey: Bytes;
  try {
    masterKey = concat(await combine(shares));
  } catch (cause) {
    throw new IntegrityError("Two different shares are needed", { cause });
  }
  const privateKey = await decryptRecord("private-key", masterKey, userId, encryptedPrivateKey);
  return { masterKey, keyPair: await importKeyPair(privateKey) };
}

/** Shows the server that the user has the recovery code, without sending the share. */
export function recoveryProof(share3: Bytes, userId: string): Promise<Bytes> {
  return hkdf(share3, labelled("recovery-proof", userId));
}
