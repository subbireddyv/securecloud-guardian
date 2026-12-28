import { Aes256Gcm, CipherSuite, DhkemP256HkdfSha256, HkdfSha256 } from "@hpke/core";

import { concat, uuidBytes, type Bytes } from "./bytes";
import { IntegrityError } from "./errors";
import { labelled } from "./keys";

export const hpke = new CipherSuite({
  kem: new DhkemP256HkdfSha256(),
  kdf: new HkdfSha256(),
  aead: new Aes256Gcm(),
});

const ENC_BYTES = 65;
const WRAPPED_BYTES = 113;
const HASH_BYTES = 32;

/**
 * A file key with the hash of the content it was used for. It comes only from
 * FileEncryptor or openFileKey, so the hash is always one that this browser
 * calculated or that opened a wrapped key.
 */
export interface FileAccess {
  readonly fileId: string;
  readonly fileKey: Bytes;
  readonly fileHash: Bytes;
}

export interface ShareParties {
  senderId: string;
  receiverId: string;
}

export function shareInfo(fileId: string, parties: ShareParties, fileHash: Bytes): Bytes {
  if (fileHash.length !== HASH_BYTES) throw new IntegrityError("The file hash is not valid");
  return concat(
    labelled("share", fileId),
    uuidBytes(parties.senderId),
    uuidBytes(parties.receiverId),
    fileHash,
  );
}

export async function wrapFileKey(
  access: FileAccess,
  parties: ShareParties,
  sender: CryptoKeyPair,
  receiverPublicKey: CryptoKey,
): Promise<Bytes> {
  const { enc, ct } = await hpke.seal(
    {
      senderKey: sender,
      recipientPublicKey: receiverPublicKey,
      info: shareInfo(access.fileId, parties, access.fileHash),
    },
    access.fileKey,
  );
  return concat(new Uint8Array(enc), new Uint8Array(ct));
}

/**
 * Opens a wrapped key. The hash may come from the server: a wrong one does not open
 * the key, and FileDecryptor still compares it with the bytes that arrive.
 */
export async function openFileKey(
  wrapped: Bytes,
  fileId: string,
  parties: ShareParties,
  senderPublicKey: CryptoKey,
  receiver: CryptoKeyPair,
  fileHash: Bytes,
): Promise<FileAccess> {
  const info = shareInfo(fileId, parties, fileHash);
  if (wrapped.length !== WRAPPED_BYTES) throw new IntegrityError("The wrapped key is not valid");
  try {
    const fileKey = await hpke.open(
      { recipientKey: receiver, senderPublicKey, enc: wrapped.slice(0, ENC_BYTES), info },
      wrapped.slice(ENC_BYTES),
    );
    return { fileId, fileKey: new Uint8Array(fileKey), fileHash: fileHash.slice() };
  } catch (cause) {
    throw new IntegrityError(
      "The wrapped key does not match this file, content, sender or receiver",
      { cause },
    );
  }
}
