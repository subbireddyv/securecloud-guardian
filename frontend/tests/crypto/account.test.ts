import { beforeAll, describe, expect, test } from "vitest";

import { base32Decode, base32Encode } from "../../src/crypto/base32";
import { concat, randomBytes, sha256, utf8, type Bytes } from "../../src/crypto/bytes";
import { IntegrityError, RecoveryCodeError } from "../../src/crypto/errors";
import { createKeyPair, exportPublicKey } from "../../src/crypto/keyPair";
import {
  createMasterKey,
  recoveryProof,
  splitMasterKey,
  unlockAccount,
  type MasterKeyShares,
} from "../../src/crypto/masterKey";
import { decryptRecord, encryptRecord, type RecordType } from "../../src/crypto/records";
import { decodeRecoveryCode, encodeRecoveryCode } from "../../src/crypto/recoveryCode";
import { ALICE, BOB, changed } from "./helpers";

describe("master key shares", () => {
  let masterKey: Bytes;
  let publicKey: Bytes;
  let shares: MasterKeyShares;
  let encryptedPrivateKey: Bytes;

  beforeAll(async () => {
    masterKey = createMasterKey();
    shares = await splitMasterKey(masterKey);
    const { keyPair, privateKeyBytes } = await createKeyPair();
    publicKey = await exportPublicKey(keyPair.publicKey);
    encryptedPrivateKey = await encryptRecord("private-key", masterKey, ALICE, privateKeyBytes);
  });

  const unlock = (used: Bytes[]) => unlockAccount(used, ALICE, encryptedPrivateKey);

  test.each<[keyof MasterKeyShares, keyof MasterKeyShares]>([
    ["share1", "share2"],
    ["share1", "share3"],
    ["share2", "share3"],
  ])("%s and %s unlock the account", async (first, second) => {
    const account = await unlock([shares[first], shares[second]]);
    expect(account.masterKey).toEqual(masterKey);
    expect(await exportPublicKey(account.keyPair.publicKey)).toEqual(publicKey);
  });

  test("one share alone, or the same share twice, fails", async () => {
    await expect(unlock([shares.share1])).rejects.toThrow("Two different shares are needed");
    await expect(unlock([shares.share1, shares.share1])).rejects.toThrow(
      "Two different shares are needed",
    );
  });

  test("a wrong share fails instead of returning a wrong key", async () => {
    // The last byte is the share's position, so this changes only its content.
    const damaged = changed(shares.share2, 0);
    await expect(unlock([shares.share1, damaged])).rejects.toThrow("the key is wrong");
    const old = await splitMasterKey(createMasterKey());
    await expect(unlock([shares.share1, old.share2])).rejects.toThrow(IntegrityError);
  });

  test("new shares of the same key do not mix with the old ones", async () => {
    const renewed = await splitMasterKey(masterKey);
    await expect(unlock([shares.share3, renewed.share2])).rejects.toThrow(IntegrityError);
    expect((await unlock([renewed.share2, renewed.share3])).masterKey).toEqual(masterKey);
  });

  test("a share is not the master key", () => {
    for (const share of Object.values(shares) as Bytes[]) {
      expect(share.slice(0, 32)).not.toEqual(masterKey);
    }
  });
});

describe("encrypted records", () => {
  const secret = randomBytes(32);
  const plaintext = utf8("content");

  test("the same content gets a new nonce on every save", async () => {
    const first = await encryptRecord("known-keys", secret, ALICE, plaintext);
    const second = await encryptRecord("known-keys", secret, ALICE, plaintext);
    expect(first.slice(1, 13)).not.toEqual(second.slice(1, 13));
    expect(await decryptRecord("known-keys", secret, ALICE, second)).toEqual(plaintext);
  });

  test("a record fails for another user, type or secret, or after a change", async () => {
    const record = await encryptRecord("known-keys", secret, ALICE, plaintext);
    const attempts: [RecordType, Bytes, string, Bytes][] = [
      ["known-keys", secret, BOB, record],
      ["private-key", secret, ALICE, record],
      ["known-keys", changed(secret), ALICE, record],
      ["known-keys", secret, ALICE, changed(record)],
      ["known-keys", secret, ALICE, changed(record, 1)],
      ["known-keys", secret, ALICE, record.slice(0, 5)],
      ["known-keys", secret, ALICE, new Uint8Array()],
    ];
    for (const attempt of attempts) {
      await expect(decryptRecord(...attempt)).rejects.toThrow(IntegrityError);
    }
  });

  test("an unknown version is named in the error", async () => {
    const record = await encryptRecord("known-keys", secret, ALICE, plaintext);
    await expect(decryptRecord("known-keys", secret, ALICE, changed(record, 0))).rejects.toThrow(
      "unknown version",
    );
  });
});

describe("recovery code", () => {
  const share = randomBytes(33);
  let code: string;

  beforeAll(async () => {
    code = await encodeRecoveryCode(share);
  });

  test("gives back the share, in any case and spacing", async () => {
    expect(code).toMatch(/^([A-Z2-7]{4}-){15}[A-Z2-7]$/);
    expect(await decodeRecoveryCode(code)).toEqual(share);
    expect(await decodeRecoveryCode(`  ${code.toLowerCase().replaceAll("-", " ")}\n`)).toEqual(share);
  });

  test("one wrong character is caught at every position", async () => {
    const letters = code.replaceAll("-", "");
    for (let i = 0; i < letters.length; i += 1) {
      const wrong = letters[i] === "A" ? "B" : "A";
      const typed = letters.slice(0, i) + wrong + letters.slice(i + 1);
      await expect(decodeRecoveryCode(typed), `position ${String(i)}`).rejects.toThrow(RecoveryCodeError);
    }
  });

  test("two swapped neighbours are caught", async () => {
    const letters = code.replaceAll("-", "");
    for (let i = 0; i + 1 < letters.length; i += 1) {
      if (letters.charAt(i) === letters.charAt(i + 1)) continue;
      const typed = letters.slice(0, i) + letters.charAt(i + 1) + letters.charAt(i) + letters.slice(i + 2);
      await expect(decodeRecoveryCode(typed), `position ${String(i)}`).rejects.toThrow(RecoveryCodeError);
    }
  });

  test.each([
    ["nothing", () => ""],
    ["a missing character", () => code.slice(0, -1)],
    ["an extra character", () => `${code}A`],
    ["a character that is never used", () => `0${code.slice(1)}`],
  ])("%s is caught", async (_, typed) => {
    await expect(decodeRecoveryCode(typed())).rejects.toThrow(RecoveryCodeError);
  });

  test("a code from an unknown version is refused", async () => {
    const body = concat(new Uint8Array([2]), share);
    const future = base32Encode(concat(body, (await sha256(body)).subarray(0, 4)));
    await expect(decodeRecoveryCode(future)).rejects.toThrow("unknown version");
  });

  test("the proof differs between users and does not contain the share", async () => {
    const proof = await recoveryProof(share, ALICE);
    expect(proof).not.toEqual(await recoveryProof(share, BOB));
    expect(proof).not.toEqual(share.slice(0, 32));
  });
});

// RFC 4648, section 10, without padding.
test.each([
  ["", ""],
  ["f", "MY"],
  ["fo", "MZXQ"],
  ["foo", "MZXW6"],
  ["foob", "MZXW6YQ"],
  ["fooba", "MZXW6YTB"],
  ["foobar", "MZXW6YTBOI"],
])("Base32 of %j is %j", (text, encoded) => {
  expect(base32Encode(utf8(text))).toBe(encoded);
  expect(base32Decode(encoded)).toEqual(utf8(text));
});
