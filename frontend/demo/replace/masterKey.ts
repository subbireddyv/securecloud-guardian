import type { Bytes } from "../../src/crypto/bytes";
import * as real from "../../src/crypto/masterKey";
import { detailsKeys } from "../server/details";

export * from "../../src/crypto/masterKey";

/** The real functions. They also give the key to the part that locks the personal details. */
export function createMasterKey(): Bytes {
  const masterKey = real.createMasterKey();
  detailsKeys.created(masterKey);
  return masterKey;
}

export const unlockAccount: typeof real.unlockAccount = async (shares, userId, encryptedPrivateKey) => {
  const account = await real.unlockAccount(shares, userId, encryptedPrivateKey);
  detailsKeys.unlocked(userId, account.masterKey);
  return account;
};
