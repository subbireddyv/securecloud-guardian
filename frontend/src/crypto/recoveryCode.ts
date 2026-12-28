import { base32Decode, base32Encode } from "./base32";
import { concat, isEqual, sha256, type Bytes } from "./bytes";
import { RecoveryCodeError } from "./errors";

const VERSION = 1;
const SHARE_BYTES = 33;
const CHECK_BYTES = 4;
const CODE_BYTES = 1 + SHARE_BYTES + CHECK_BYTES;

export async function encodeRecoveryCode(share3: Bytes): Promise<string> {
  if (share3.length !== SHARE_BYTES) throw new TypeError("The share has the wrong length");
  const body = concat(new Uint8Array([VERSION]), share3);
  const check = (await sha256(body)).subarray(0, CHECK_BYTES);
  return (base32Encode(concat(body, check)).match(/.{1,4}/g) ?? []).join("-");
}

export async function decodeRecoveryCode(code: string): Promise<Bytes> {
  const bytes = base32Decode(code.replace(/[\s-]/g, "").toUpperCase());
  if (bytes?.length !== CODE_BYTES) {
    throw new RecoveryCodeError("The recovery code has missing, extra or invalid characters");
  }
  const body = bytes.slice(0, 1 + SHARE_BYTES);
  const check = (await sha256(body)).subarray(0, CHECK_BYTES);
  if (!isEqual(check, bytes.subarray(1 + SHARE_BYTES))) {
    throw new RecoveryCodeError("The recovery code has a typing mistake");
  }
  if (body[0] !== VERSION) {
    throw new RecoveryCodeError("The recovery code is from an unknown version");
  }
  return body.slice(1);
}
