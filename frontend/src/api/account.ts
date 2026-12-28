import { sha256, type Bytes } from "../crypto/bytes";
import { RecoveryCodeError } from "../crypto/errors";
import { createKeyPair, exportPublicKey } from "../crypto/keyPair";
import {
  createMasterKey,
  recoveryProof,
  splitMasterKey,
  unlockAccount,
} from "../crypto/masterKey";
import { decryptRecord, encryptRecord, recordKey } from "../crypto/records";
import { decodeRecoveryCode, encodeRecoveryCode } from "../crypto/recoveryCode";
import { fromBase64Url, toBase64Url } from "./encoding";
import { ApiError, getJson, postJson } from "./http";
import { endPasswordSteps, passwordStep } from "./password";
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

interface NewPassword {
  registrationRecord: string;
  exportKey: string;
}

/** Runs OPAQUE registration. "ask" sends the request to the right route and returns the reply. */
async function registerPassword<Reply extends { registrationResponse: string }>(
  password: string,
  ask: (registrationRequest: string) => Promise<Reply>,
): Promise<NewPassword & { reply: Reply }> {
  try {
    const { clientRegistrationState, registrationRequest } = await passwordStep(
      "startRegistration",
      { password },
    );
    const reply = await ask(registrationRequest);
    const { registrationRecord, exportKey } = await passwordStep("finishRegistration", {
      clientRegistrationState,
      registrationResponse: reply.registrationResponse,
      password,
      keyStretching: KEY_STRETCHING,
    });
    return { registrationRecord, exportKey, reply };
  } finally {
    endPasswordSteps();
  }
}

export async function isSignUpOpen(): Promise<boolean> {
  return (await getJson<{ open: boolean }>("/signup")).open;
}

/** Without an invite, this works only while sign-up is open. */
export async function signUp(
  inviteToken: string | undefined,
  username: string,
  password: string,
): Promise<NewRecoveryCode> {
  const { registrationRecord, exportKey, reply } = await registerPassword(
    password,
    (registrationRequest) =>
      postJson<{
        signUpToken: string;
        userId: string;
        username: string;
        registrationResponse: string;
      }>("/signup/start", { ...(inviteToken && { inviteToken }), username, registrationRequest }),
  );

  const { userId } = reply;
  const masterKey = createMasterKey();
  const { keyPair, privateKeyBytes } = await createKeyPair();
  const encryptedPrivateKey = await encryptRecord("private-key", masterKey, userId, privateKeyBytes);
  const { code, proof, body } = await protectMasterKey(masterKey, exportKey, userId);
  await postJson("/signup/finish", {
    signUpToken: reply.signUpToken,
    registrationRecord,
    publicKey: toBase64Url(await exportPublicKey(keyPair.publicKey)),
    encryptedPrivateKey: toBase64Url(encryptedPrivateKey),
    ...body,
  });
  return askForGroups(code, () =>
    postJson("/signup/activate", {
      username: reply.username,
      recoveryProof: toBase64Url(proof),
    }),
  );
}

/** Proves the password without sending it. The server still has to check the last message. */
async function provePassword(username: string, password: string) {
  try {
    const { clientLoginState, startLoginRequest } = await passwordStep("startLogin", { password });
    const { loginId, loginResponse } = await postJson<{ loginId: string; loginResponse: string }>(
      "/login/start",
      { username, loginRequest: startLoginRequest },
    );
    const result = await passwordStep("finishLogin", {
      clientLoginState,
      loginResponse,
      password,
      keyStretching: KEY_STRETCHING,
    });
    if (!result) {
      // The browser notices a wrong password first. The server refuses this message and
      // writes the failed login to the audit log.
      await postJson("/login/finish", { loginId, loginFinish: "wrong-password" });
      throw new ApiError(401, "login_failed");
    }
    return { loginId, loginFinish: result.finishLoginRequest, exportKey: result.exportKey };
  } finally {
    endPasswordSteps();
  }
}

export async function logIn(username: string, password: string): Promise<Session> {
  const { loginId, loginFinish, exportKey } = await provePassword(username, password);
  const account = await postJson<{
    userId: string;
    username: string;
    role: Role;
    sessionSeconds: number;
    encryptedPrivateKey: string;
    encryptedShare1: string;
    share2: string;
  }>("/login/finish", { loginId, loginFinish });
  const { userId } = account;
  const share1 = await decryptRecord(
    "share-1",
    fromBase64Url(exportKey),
    userId,
    fromBase64Url(account.encryptedShare1),
  );
  const { masterKey, keyPair } = await unlockAccount(
    [share1, fromBase64Url(account.share2)],
    userId,
    fromBase64Url(account.encryptedPrivateKey),
  );
  return new Session(account, {
    keyPair,
    // The page keeps this key and not the master key.
    knownKeysKey: await recordKey("known-keys", masterKey, userId),
  });
}

/** The recovery code stays the same. All other sessions of this user end. */
export async function changePassword(
  { userId, username }: Session,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const proof = await provePassword(username, currentPassword);
  const { registrationRecord, exportKey, reply } = await registerPassword(
    newPassword,
    (registrationRequest) =>
      postJson<{ changeToken: string; registrationResponse: string; encryptedShare1: string }>(
        "/password/start",
        { loginId: proof.loginId, loginFinish: proof.loginFinish, registrationRequest },
      ),
  );
  const share1 = await decryptRecord(
    "share-1",
    fromBase64Url(proof.exportKey),
    userId,
    fromBase64Url(reply.encryptedShare1),
  );
  const encryptedShare1 = await encryptRecord("share-1", fromBase64Url(exportKey), userId, share1);
  await postJson("/password/finish", {
    changeToken: reply.changeToken,
    registrationRecord,
    encryptedShare1: toBase64Url(encryptedShare1),
  });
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
    const { registrationRecord, exportKey } = await registerPassword(
      newPassword,
      (registrationRequest) =>
        postJson<{ registrationResponse: string }>("/recovery/password", {
          recoveryToken,
          registrationRequest,
        }),
    );
    const { code, body } = await protectMasterKey(masterKey, exportKey, userId);
    return askForGroups(code, () =>
      postJson("/recovery/finish", { recoveryToken, registrationRecord, ...body }),
    );
  };
}
