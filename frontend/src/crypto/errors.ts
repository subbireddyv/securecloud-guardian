/** Data was changed, or the wrong key, ID or hash was used. AES-GCM cannot tell which. */
export class IntegrityError extends Error {
  override name = "IntegrityError";
}

export class RecoveryCodeError extends Error {
  override name = "RecoveryCodeError";
}
