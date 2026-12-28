import { beforeAll, describe, expect, test } from "vitest";

import type { Bytes } from "../../src/crypto/bytes";
import { IntegrityError } from "../../src/crypto/errors";
import { openFileKey, wrapFileKey } from "../../src/crypto/fileKey";
import {
  createKeyPair,
  exportPublicKey,
  fingerprint,
  importKeyPair,
  importPublicKey,
} from "../../src/crypto/keyPair";
import { ALICE, BOB, CAROL, changed, encryptFile, FILE_ID, OTHER_FILE_ID, sampleBytes } from "./helpers";

let alice: CryptoKeyPair;
let bob: CryptoKeyPair;
let carol: CryptoKeyPair;

beforeAll(async () => {
  [alice, bob, carol] = (await Promise.all([createKeyPair(), createKeyPair(), createKeyPair()])).map(
    (created) => created.keyPair,
  ) as [CryptoKeyPair, CryptoKeyPair, CryptoKeyPair];
});

describe("a file key shared by Alice with Bob", () => {
  const parties = { senderId: ALICE, receiverId: BOB };
  let wrapped: Bytes;
  let fileKey: Bytes;
  let fileHash: Bytes;

  beforeAll(async () => {
    const { access } = await encryptFile(sampleBytes(10));
    ({ fileKey, fileHash } = access);
    wrapped = await wrapFileKey(access, parties, alice, bob.publicKey);
  });

  test("opens for Bob", async () => {
    expect(wrapped).toHaveLength(113);
    const opened = await openFileKey(wrapped, FILE_ID, parties, alice.publicKey, bob, fileHash);
    expect(opened).toEqual({ fileId: FILE_ID, fileKey, fileHash });
  });

  test.each<[string, () => Promise<unknown>]>([
    ["another file", () => openFileKey(wrapped, OTHER_FILE_ID, parties, alice.publicKey, bob, fileHash)],
    ["another sender ID", () => openFileKey(wrapped, FILE_ID, { ...parties, senderId: CAROL }, alice.publicKey, bob, fileHash)],
    ["another receiver ID", () => openFileKey(wrapped, FILE_ID, { ...parties, receiverId: CAROL }, alice.publicKey, bob, fileHash)],
    ["another file hash", () => openFileKey(wrapped, FILE_ID, parties, alice.publicKey, bob, changed(fileHash))],
    ["a short file hash", () => openFileKey(wrapped, FILE_ID, parties, alice.publicKey, bob, fileHash.slice(1))],
    ["another sender key", () => openFileKey(wrapped, FILE_ID, parties, carol.publicKey, bob, fileHash)],
    ["another receiver key", () => openFileKey(wrapped, FILE_ID, parties, alice.publicKey, carol, fileHash)],
    ["changed bytes", () => openFileKey(changed(wrapped), FILE_ID, parties, alice.publicKey, bob, fileHash)],
    ["missing bytes", () => openFileKey(wrapped.slice(1), FILE_ID, parties, alice.publicKey, bob, fileHash)],
  ])("does not open with %s", async (_, open) => {
    await expect(open()).rejects.toThrow(IntegrityError);
  });

  test("Bob cannot make a share for Carol that looks like it came from Alice", async () => {
    const opened = await openFileKey(wrapped, FILE_ID, parties, alice.publicKey, bob, fileHash);
    const forgedParties = { senderId: ALICE, receiverId: CAROL };
    const forged = await wrapFileKey(opened, forgedParties, bob, carol.publicKey);
    await expect(
      openFileKey(forged, FILE_ID, forgedParties, alice.publicKey, carol, fileHash),
    ).rejects.toThrow(IntegrityError);
  });
});

test("the owner opens their own copy and shares it with the same hash", async () => {
  const { access } = await encryptFile(sampleBytes(10));
  const own = { senderId: ALICE, receiverId: ALICE };
  const ownCopy = await wrapFileKey(access, own, alice, alice.publicKey);

  const opened = await openFileKey(ownCopy, FILE_ID, own, alice.publicKey, alice, access.fileHash);
  const parties = { senderId: ALICE, receiverId: BOB };
  const wrapped = await wrapFileKey(opened, parties, alice, bob.publicKey);
  const received = await openFileKey(wrapped, FILE_ID, parties, alice.publicKey, bob, access.fileHash);
  expect(received.fileKey).toEqual(access.fileKey);
});

describe("key pairs", () => {
  test("a saved private key gives back the same public key and cannot be exported", async () => {
    const { keyPair, privateKeyBytes } = await createKeyPair();
    const again = await importKeyPair(privateKeyBytes);
    expect(await exportPublicKey(again.publicKey)).toEqual(await exportPublicKey(keyPair.publicKey));
    expect(keyPair.privateKey.extractable).toBe(false);
    expect(again.privateKey.extractable).toBe(false);
  });

  test("fingerprints are 40 hex characters and differ between keys", async () => {
    const [first, second] = await Promise.all([fingerprint(alice.publicKey), fingerprint(bob.publicKey)]);
    expect(first).toMatch(/^[0-9a-f]{40}$/);
    expect(first).not.toBe(second);
  });

  test("public keys that are not valid are refused", async () => {
    const valid = await exportPublicKey(alice.publicKey);
    for (const bad of [new Uint8Array(), valid.slice(1), changed(valid), changed(valid, 0)]) {
      await expect(importPublicKey(bad)).rejects.toThrow(IntegrityError);
    }
    expect(await exportPublicKey(await importPublicKey(valid))).toEqual(valid);
  });
});
