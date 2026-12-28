import { beforeAll, describe, expect, test, vi } from "vitest";

import { concat, isEqual, sha256, type Bytes } from "../../src/crypto/bytes";
import { IntegrityError, UnreadableError } from "../../src/crypto/errors";
import { FileDecryptor, type DecryptedFile } from "../../src/crypto/fileDecryptor";
import { FileEncryptor } from "../../src/crypto/fileEncryptor";
import {
  CHUNK_SIZE,
  encryptChunk,
  encryptDetails,
  hashFile,
  MAX_FILE_SIZE,
  MAX_UPLOAD_SIZE,
} from "../../src/crypto/fileFormat";
import type { FileAccess } from "../../src/crypto/fileKey";
import { deriveAesKey } from "../../src/crypto/keys";
import {
  changed,
  encryptFile,
  FILE_ID,
  OTHER_FILE_ID,
  sampleBytes,
  type EncryptedFile,
} from "./helpers";

async function decrypt(
  access: FileAccess,
  encryptedDetails: Bytes,
  chunks: Bytes[],
): Promise<DecryptedFile> {
  const decryptor = await FileDecryptor.create(access, encryptedDetails);
  for (const chunk of chunks) await decryptor.addChunk(chunk);
  return decryptor.finish();
}

describe("file sizes", () => {
  test.each([
    ["0 bytes", 0, 1],
    ["1 byte", 1, 1],
    ["exactly 4 MiB", CHUNK_SIZE, 1],
    ["4 MiB + 1 byte", CHUNK_SIZE + 1, 2],
    ["several chunks", 3 * CHUNK_SIZE + 123, 4],
  ])("%s", async (_, size, chunkTotal) => {
    const content = sampleBytes(size);
    const file = await encryptFile(content);
    expect(file.chunks).toHaveLength(chunkTotal);

    const result = await decrypt(file.access, file.encryptedDetails, file.chunks);
    expect(result.details).toEqual({ name: "notes.txt", type: "text/plain", size, chunks: chunkTotal });
    expect(isEqual(new Uint8Array(await result.content.arrayBuffer()), content)).toBe(true);
  });

  test("a file over 400 MiB is refused", async () => {
    const tooLarge = { size: MAX_UPLOAD_SIZE + 1, type: "" } as Blob;
    await expect(FileEncryptor.create(tooLarge, "big", FILE_ID)).rejects.toThrow(RangeError);
  });
});

describe("damaged files", () => {
  let file: EncryptedFile;
  let a: Bytes;
  let b: Bytes;
  let c: Bytes;

  beforeAll(async () => {
    file = await encryptFile(sampleBytes(2 * CHUNK_SIZE + 10));
    [a, b, c] = file.chunks as [Bytes, Bytes, Bytes];
  });

  const attempt = (chunks: Bytes[]) => decrypt(file.access, file.encryptedDetails, chunks);

  test.each<[string, () => Bytes[]]>([
    ["changed content", () => [a, changed(b, 0), c]],
    ["a changed tag", () => [a, b, changed(c)]],
    ["a shortened chunk", () => [a, b, c.slice(0, -1)]],
    ["chunks in another order", () => [b, a, c]],
    ["a missing first chunk", () => [b, c]],
    ["a missing middle chunk", () => [a, c]],
    ["a missing last chunk", () => [a, b]],
    ["no chunks", () => []],
    ["a repeated chunk", () => [a, a, c]],
    ["a repeated chunk at the end", () => [a, b, c, c]],
  ])("%s", async (_, chunks) => {
    await expect(attempt(chunks())).rejects.toThrow(IntegrityError);
  });

  test("a moved chunk is refused at once, before the file hash is checked", async () => {
    const decryptor = await FileDecryptor.create(file.access, file.encryptedDetails);
    await expect(decryptor.addChunk(b)).rejects.toThrow("Chunk 0 is damaged");
  });

  test("a chunk made for another total is refused at once", async () => {
    const key = await deriveAesKey(file.access.fileKey, "file-content", FILE_ID);
    const chunk = await encryptChunk(key, FILE_ID, 0, 2, sampleBytes(CHUNK_SIZE));
    const decryptor = await FileDecryptor.create(file.access, file.encryptedDetails);
    await expect(decryptor.addChunk(chunk)).rejects.toThrow("Chunk 0 is damaged");
  });

  test("an extra chunk made with the right key", async () => {
    const key = await deriveAesKey(file.access.fileKey, "file-content", FILE_ID);
    const extra = await encryptChunk(key, FILE_ID, 3, 3, sampleBytes(10));
    await expect(attempt([a, b, c, extra])).rejects.toThrow("too many chunks");
  });

  test("a chunk from another file, even with the same key", async () => {
    const key = await deriveAesKey(file.access.fileKey, "file-content", OTHER_FILE_ID);
    const foreign = await encryptChunk(key, OTHER_FILE_ID, 0, 3, sampleBytes(CHUNK_SIZE));
    await expect(attempt([foreign, b, c])).rejects.toThrow(IntegrityError);

    const other = await encryptFile(sampleBytes(2 * CHUNK_SIZE + 10));
    await expect(attempt([other.chunks[0] as Bytes, b, c])).rejects.toThrow(IntegrityError);
  });

  test("details that were changed or belong to another file", async () => {
    const other = await encryptFile(sampleBytes(1), OTHER_FILE_ID);
    for (const details of [changed(file.encryptedDetails, 0), other.encryptedDetails]) {
      await expect(decrypt(file.access, details, file.chunks)).rejects.toThrow(IntegrityError);
    }
  });

  test("a failed file cannot be finished by sending the right chunk later", async () => {
    const decryptor = await FileDecryptor.create(file.access, file.encryptedDetails);
    await expect(decryptor.addChunk(changed(a))).rejects.toThrow(IntegrityError);
    await expect(decryptor.addChunk(a)).rejects.toThrow(IntegrityError);
    await expect(decryptor.addChunk(c)).resolves.toBeUndefined();
    await expect(decryptor.finish()).rejects.toThrow(IntegrityError);
  });
});

describe("a receiver who knows the file key", () => {
  // Every AES-GCM check passes in these tests. Only the file hash can catch them.
  const content = sampleBytes(100);
  let file: EncryptedFile;

  beforeAll(async () => {
    file = await encryptFile(content);
  });

  test("cannot replace the content", async () => {
    const key = await deriveAesKey(file.access.fileKey, "file-content", FILE_ID);
    const forged = await encryptChunk(key, FILE_ID, 0, 1, sampleBytes(100, 2));

    const decryptor = await FileDecryptor.create(file.access, file.encryptedDetails);
    await expect(decryptor.addChunk(forged)).resolves.toBeUndefined();
    await expect(decryptor.finish()).rejects.toThrow("not what the sender shared");
  });

  test("cannot replace the file name", async () => {
    const key = await deriveAesKey(file.access.fileKey, "file-details", FILE_ID);
    const forged = await encryptDetails(key, FILE_ID, {
      name: "invoice.exe",
      type: "text/plain",
      size: 100,
      chunks: 1,
    });
    await expect(decrypt(file.access, forged, file.chunks)).rejects.toThrow(
      "not what the sender shared",
    );
  });
});

test("content that does not match the size in the details is refused", async () => {
  const { access } = await encryptFile(sampleBytes(1));
  const contentKey = await deriveAesKey(access.fileKey, "file-content", FILE_ID);
  const detailsKey = await deriveAesKey(access.fileKey, "file-details", FILE_ID);
  const chunk = await encryptChunk(contentKey, FILE_ID, 0, 1, sampleBytes(10));
  const details = { name: "a", type: "", size: 11, chunks: 1 };
  const encryptedDetails = await encryptDetails(detailsKey, FILE_ID, details);
  const fileHash = await hashFile(FILE_ID, encryptedDetails, [await sha256(chunk)]);
  await expect(decrypt({ ...access, fileHash }, encryptedDetails, [chunk])).rejects.toThrow(
    "size does not match",
  );
});

test.each([
  ["a wrong chunk count", { name: "a", type: "", size: 1, chunks: 2 }],
  ["a negative size", { name: "a", type: "", size: -1, chunks: 1 }],
  ["a size over the limit", { name: "a", type: "", size: MAX_FILE_SIZE + 1, chunks: 129 }],
])("details with %s are refused", async (_, details) => {
  const { access } = await encryptFile(sampleBytes(1));
  const key = await deriveAesKey(access.fileKey, "file-details", FILE_ID);
  const encrypted = await encryptDetails(key, FILE_ID, details);
  await expect(FileDecryptor.create(access, encrypted)).rejects.toThrow("not valid");
});

test("a file of 512 MiB from before the upload limit was lowered can be opened", async () => {
  const { access } = await encryptFile(sampleBytes(1));
  const key = await deriveAesKey(access.fileKey, "file-details", FILE_ID);
  const details = { name: "old", type: "", size: MAX_FILE_SIZE, chunks: 128 };
  const encrypted = await encryptDetails(key, FILE_ID, details);
  await expect(FileDecryptor.create(access, encrypted)).resolves.toBeDefined();
});

test("a file that the browser can no longer read is not given out", async () => {
  const file = await encryptFile(sampleBytes(CHUNK_SIZE + 5));
  const read = vi
    .spyOn(Blob.prototype, "arrayBuffer")
    .mockRejectedValue(new DOMException("lost", "NotReadableError"));
  try {
    const attempt = decrypt(file.access, file.encryptedDetails, file.chunks);
    await expect(attempt).rejects.toThrow(UnreadableError);
  } finally {
    read.mockRestore();
  }
});

describe("encrypting", () => {
  test("two calls at once return different chunks, in order", async () => {
    const content = sampleBytes(CHUNK_SIZE + 5);
    const encryptor = await FileEncryptor.create(new Blob([content]), "a", FILE_ID);
    const chunks = await Promise.all([encryptor.nextChunk(), encryptor.nextChunk()]);
    expect(await encryptor.nextChunk()).toBeUndefined();
    const result = await decrypt(
      await encryptor.finish(),
      encryptor.encryptedDetails,
      chunks as Bytes[],
    );
    expect(result.content.size).toBe(content.length);
  });

  test("a file key is not given out before every chunk is encrypted", async () => {
    const encryptor = await FileEncryptor.create(new Blob(["abc"]), "a", FILE_ID);
    await expect(encryptor.finish()).rejects.toThrow("Not every chunk");
  });

  test("the same file gets a new key each time", async () => {
    const [first, second] = await Promise.all([encryptFile(sampleBytes(9)), encryptFile(sampleBytes(9))]);
    expect(first.access.fileKey).not.toEqual(second.access.fileKey);
    expect(first.chunks).not.toEqual(second.chunks);
  });

  test("the length of the details does not show the length of the name", async () => {
    const short = await encryptFile(concat(), FILE_ID, "a");
    const long = await encryptFile(concat(), FILE_ID, "a".repeat(150));
    expect(short.encryptedDetails.length).toBe(256 + 16);
    expect(long.encryptedDetails.length).toBe(256 + 16);
  });
});
