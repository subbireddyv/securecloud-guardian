import * as opaque from "@serenity-kit/opaque";

import { sha256, type Bytes } from "../crypto/bytes";
import { RecoveryCodeError } from "../crypto/errors";
import { createKeyPair, exportPublicKey } from "../crypto/keyPair";
import {
  createMasterKey,
  recoveryProof,
  splitMasterKey,
  unlockAccount,
} from "../crypto/masterKey";
import { decryptRecord, encryptRecord } from "../crypto/records";
import { decodeRecoveryCode, encodeRecoveryCode } from "../crypto/recoveryCode";
import { fromBase64Url, toBase64Url } from "./encoding";
import { ApiError, postJson } from "./http";
import { Session, type Role } from "./session";

const KEY_STRETCHING = "memory-constrained";
const GROUPS_TO_CHECK = 3;

/** A new recovery code. Show it once, then ask for the groups with these numbers. */
export interface NewRecoveryCode {
  code: string;
  /** Positions of the groups to ask for, starting at 0. */
  askedGroups: number[];
  /** Nothing is final before this succeeds. A typing mistake can be corrected. */
  confirm: (typedGroups: string[]) => Promise<void>;
}

function pickGroups(total: number): number[] {
  const positions = Array.from({ length: total }, (_, position) => position);
  const picked: number[] = [];
  while (picked.length < GROUPS_TO_CHECK) {
    const [random = 0] = crypto.getRandomValues(new Uint32Array(1));
    picked.push(...positions.splice(random % positions.length, 1));
  }
  return picked.sort((a, b) => a - b);
}

function askForGroups(code: string, afterwards: () => Promise<void>): NewRecoveryCode {
  // The last group has a single character, which would be too easy to guess.
  const groups = code.split("-").slice(0, -1);
  const askedGroups = pickGroups(groups.length);
  return {
    code,
    askedGroups,
    confirm: async (typedGroups) => {
      const typed = typedGroups.map((group) => group.trim().toUpperCase());
      const isRight =
        typed.length === askedGroups.length &&
        askedGroups.every((position, i) => groups[position] === typed[i]);
      if (!isRight) throw new RecoveryCodeError("These groups do not match the recovery code");
      await afterwards();
    },
  };
}

interface ProtectedShares {
  code: string;
  proof: Bytes;
  body: { encryptedShare1: string; share2: string; recoveryProofHash: string };
}

async function protectMasterKey(
  masterKey: Bytes,
  exportKey: string,
  userId: string,
): Promise<ProtectedShares> {
  const { share1, share2, share3 } = await splitMasterKey(masterKey);
  const proof = await recoveryProof(share3);
  const encryptedShare1 = await encryptRecord("share-1", fromBase64Url(exportKey), userId, share1);
  return {
    code: await encodeRecoveryCode(share3),
    proof,
    body: {
      encryptedShare1: toBase64Url(encryptedShare1),
      share2: toBase64Url(share2),
      recoveryProofHash: toBase64Url(await sha256(proof)),
    },
  };
}

export async function signUp(
  inviteToken: string,
  username: string,
  password: string,
): Promise<NewRecoveryCode> {
  await opaque.ready;
  const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({
    password,
  });
  const started = await postJson<{
    userId: string;
    username: string;
    registrationResponse: string;
  }>("/signup/start", { inviteToken, username, registrationRequest });
  const { registrationRecord, exportKey } = opaque.client.finishRegistration({
    clientRegistrationState,
    registrationResponse: started.registrationResponse,
    password,
    keyStretching: KEY_STRETCHING,
  });

  const { userId } = started;
  const masterKey = createMasterKey();
  const { keyPair, privateKeyBytes } = await createKeyPair();
  const encryptedPrivateKey = await encryptRecord("private-key", masterKey, userId, privateKeyBytes);
  const { code, proof, body } = await protectMasterKey(masterKey, exportKey, userId);
  await postJson("/signup/finish", {
    inviteToken,
    username: started.username,
    registrationRecord,
    publicKey: toBase64Url(await exportPublicKey(keyPair.publicKey)),
    encryptedPrivateKey: toBase64Url(encryptedPrivateKey),
    ...body,
  });
  return askForGroups(code, () =>
    postJson("/signup/activate", {
      username: started.username,
      recoveryProof: toBase64Url(proof),
    }),
  );
}

export async function logIn(username: string, password: string): Promise<Session> {
  await opaque.ready;
  const { clientLoginState, startLoginRequest } = opaque.client.startLogin({ password });
  const { loginId, loginResponse } = await postJson<{ loginId: string; loginResponse: string }>(
    "/login/start",
    { username, loginRequest: startLoginRequest },
  );
  const result = opaque.client.finishLogin({
    clientLoginState,
    loginResponse,
    password,
    keyStretching: KEY_STRETCHING,
  });
  // The browser notices a wrong password first. The error is the same as from the server.
  if (!result) throw new ApiError(401, "login_failed");

  const account = await postJson<{
    userId: string;
    username: string;
    role: Role;
    encryptedPrivateKey: string;
    encryptedShare1: string;
    share2: string;
  }>("/login/finish", { loginId, loginFinish: result.finishLoginRequest });
  const share1 = await decryptRecord(
    "share-1",
    fromBase64Url(result.exportKey),
    account.userId,
    fromBase64Url(account.encryptedShare1),
  );
  const { keyPair } = await unlockAccount(
    [share1, fromBase64Url(account.share2)],
    account.userId,
    fromBase64Url(account.encryptedPrivateKey),
  );
  return new Session(account.userId, account.username, account.role, keyPair);
}

/** Checks the code, and returns a function that sets the new password. */
export async function recover(
  username: string,
  recoveryCode: string,
): Promise<(newPassword: string) => Promise<NewRecoveryCode>> {
  const share3 = await decodeRecoveryCode(recoveryCode);
  const { recoveryToken, userId, encryptedPrivateKey, share2 } = await postJson<{
    recoveryToken: string;
    userId: string;
    encryptedPrivateKey: string;
    share2: string;
  }>("/recovery/start", { username, recoveryProof: toBase64Url(await recoveryProof(share3)) });
  const { masterKey } = await unlockAccount(
    [fromBase64Url(share2), share3],
    userId,
    fromBase64Url(encryptedPrivateKey),
  );

  return async (newPassword) => {
    await opaque.ready;
    const { clientRegistrationState, registrationRequest } = opaque.client.startRegistration({
      password: newPassword,
    });
    const { registrationResponse } = await postJson<{ registrationResponse: string }>(
      "/recovery/password",
      { recoveryToken, registrationRequest },
    );
    const { registrationRecord, exportKey } = opaque.client.finishRegistration({
      clientRegistrationState,
      registrationResponse,
      password: newPassword,
      keyStretching: KEY_STRETCHING,
    });
    const { code, body } = await protectMasterKey(masterKey, exportKey, userId);
    return askForGroups(code, () =>
      postJson("/recovery/finish", { recoveryToken, registrationRecord, ...body }),
    );
  };
}
