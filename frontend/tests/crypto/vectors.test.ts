import { describe, expect, test } from "vitest";

import { hex, sha256, utf8 } from "../../src/crypto/bytes";
import {
  decryptChunk,
  decryptDetails,
  encryptChunk,
  encryptDetails,
  hashFile,
} from "../../src/crypto/fileFormat";
import { hpke, openFileKey, shareInfo } from "../../src/crypto/fileKey";
import { exportPublicKey, fingerprint, importKeyPair, importPublicKey } from "../../src/crypto/keyPair";
import { deriveAesKey, hkdf, labelled } from "../../src/crypto/keys";
import { recoveryProof } from "../../src/crypto/masterKey";
import { decryptRecord } from "../../src/crypto/records";
import { decodeRecoveryCode, encodeRecoveryCode } from "../../src/crypto/recoveryCode";
import { fromHex } from "./helpers";
import v from "./vectors/file-format.json";
import rfc from "./vectors/hpke-auth-p256.json";

test("HKDF matches RFC 5869, test case 3", async () => {
  // The only SHA-256 case with an empty salt. HKDF output can be cut, so 32 of 42 bytes match.
  const output = await hkdf(fromHex("0b".repeat(22)), new Uint8Array());
  expect(hex(output)).toBe("8da4e775a563c18f715f802a063c5a31b8a11f5c5ee1879ec3454e5f3c738d2d");
});

describe("HPKE matches the official auth mode vector", () => {
  const keyPair = async (privateKey: string, publicKey: string) => ({
    privateKey: await hpke.kem.importKey("raw", fromHex(privateKey).buffer, false),
    publicKey: await hpke.kem.importKey("raw", fromHex(publicKey).buffer, true),
  });

  test("sealing", async () => {
    const receiver = await keyPair(rfc.skRm, rfc.pkRm);
    const context = await hpke.createSenderContext({
      recipientPublicKey: receiver.publicKey,
      senderKey: await keyPair(rfc.skSm, rfc.pkSm),
      ekm: await keyPair(rfc.skEm, rfc.pkEm),
      info: fromHex(rfc.info),
    });
    expect(hex(new Uint8Array(context.enc))).toBe(rfc.enc);
    for (const { pt, aad, ct } of rfc.encryptions) {
      expect(hex(new Uint8Array(await context.seal(fromHex(pt), fromHex(aad))))).toBe(ct);
    }
  });

  test("opening", async () => {
    const context = await hpke.createRecipientContext({
      recipientKey: await keyPair(rfc.skRm, rfc.pkRm),
      senderPublicKey: (await keyPair(rfc.skSm, rfc.pkSm)).publicKey,
      enc: fromHex(rfc.enc),
      info: fromHex(rfc.info),
    });
    for (const { pt, aad, ct } of rfc.encryptions) {
      expect(hex(new Uint8Array(await context.open(fromHex(ct), fromHex(aad))))).toBe(pt);
    }
  });
});

describe("our format matches the saved vectors", () => {
  const { fileId } = v;
  const fileKey = fromHex(v.fileKey);

  test("derived file keys", async () => {
    expect(hex(await hkdf(fileKey, labelled("file-content", fileId)))).toBe(v.contentKey);
    expect(hex(await hkdf(fileKey, labelled("file-details", fileId)))).toBe(v.detailsKey);
  });

  test("chunks", async () => {
    const key = await deriveAesKey(fileKey, "file-content", fileId);
    const total = v.chunks.length;
    for (const [index, expected] of v.chunks.entries()) {
      const plaintext = fromHex(v.plainChunks[index] ?? "");
      expect(hex(await encryptChunk(key, fileId, index, total, plaintext))).toBe(expected);
      expect(await decryptChunk(key, fileId, index, total, fromHex(expected))).toEqual(plaintext);
    }
  });

  test("file details", async () => {
    const key = await deriveAesKey(fileKey, "file-details", fileId);
    expect(hex(await encryptDetails(key, fileId, v.details))).toBe(v.encryptedDetails);
    expect(await decryptDetails(key, fileId, fromHex(v.encryptedDetails))).toEqual(v.details);
  });

  test("file hash", async () => {
    const chunkHashes = await Promise.all(v.chunks.map((chunk) => sha256(fromHex(chunk))));
    expect(hex(await hashFile(fileId, fromHex(v.encryptedDetails), chunkHashes))).toBe(v.fileHash);
  });

  test("wrapped file key", async () => {
    const parties = { senderId: v.senderId, receiverId: v.receiverId };
    const fileHash = fromHex(v.fileHash);
    expect(hex(shareInfo(fileId, parties, fileHash))).toBe(v.shareInfo);
    const opened = await openFileKey(
      fromHex(v.wrappedKey),
      fileId,
      parties,
      await importPublicKey(fromHex(v.senderPublicKey)),
      await importKeyPair(fromHex(v.receiverPrivateKey)),
      fileHash,
    );
    expect(hex(opened.fileKey)).toBe(v.fileKey);
  });

  test("key pair and fingerprint", async () => {
    const { publicKey } = await importKeyPair(fromHex(v.senderPrivateKey));
    expect(hex(await exportPublicKey(publicKey))).toBe(v.senderPublicKey);
    expect(await fingerprint(publicKey)).toBe(v.senderFingerprint);
  });

  test("encrypted records", async () => {
    const masterKey = fromHex(v.masterKey);
    const user = v.senderId;
    const privateKey = await decryptRecord("private-key", masterKey, user, fromHex(v.privateKeyRecord));
    expect(hex(privateKey)).toBe(v.senderPrivateKey);
    const knownKeys = await decryptRecord("known-keys", masterKey, user, fromHex(v.knownKeysRecord));
    expect(knownKeys).toEqual(utf8("[]"));
    const share1 = await decryptRecord("share-1", fromHex(v.exportKey), user, fromHex(v.share1Record));
    expect(hex(share1)).toBe(v.share);
  });

  test("recovery code and proof", async () => {
    expect(await encodeRecoveryCode(fromHex(v.share))).toBe(v.recoveryCode);
    expect(hex(await decodeRecoveryCode(v.recoveryCode))).toBe(v.share);
    expect(hex(await recoveryProof(fromHex(v.share), v.senderId))).toBe(v.recoveryProof);
  });
});
