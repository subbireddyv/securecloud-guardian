/** Data was changed, or the wrong key, ID or hash was used. AES-GCM cannot tell which. */
export class IntegrityError extends Error {
  override name = "IntegrityError";
}

/** Somebody's public key is not the one that this user has seen before. */
export class KeyChangedError extends Error {
  override name = "KeyChangedError";
}

/** The file was unlocked and is correct, but the browser lost its own copy of it. */
export class UnreadableError extends Error {
  override name = "UnreadableError";
}

export class RecoveryCodeError extends Error {
  override name = "RecoveryCodeError";
}
