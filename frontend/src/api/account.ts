import { sha256, type Bytes } from "../crypto/bytes";
import { createKeyPair, exportPublicKey } from "../crypto/keyPair";
import {
  createMasterKey,
  recoveryProof,
  splitMasterKey,
  unlockAccount,
} from "../crypto/masterKey";
import { decryptRecord, encryptRecord, recordKey } from "../crypto/records";
import { decodeRecoveryCode, encodeRecoveryCode } from "../crypto/recoveryCode";
import type { NewInvite } from "./admin";
import { fromBase64Url, toBase64Url } from "./encoding";
import { ApiError, getJson, postJson } from "./http";
import { endPasswordSteps, passwordStep } from "./password";
import { Session, type Role } from "./session";

const KEY_STRETCHING = "memory-constrained";

/** Each name that a person can log in with has a login record of its own. */
type LoginKind = "username" | "email" | "phone";
type ForEach<T> = Partial<Record<LoginKind, T>>;

export interface NewAccount {
  inviteToken?: string | undefined;
  username: string;
  firstName: string;
  lastName: string;
  /** Only an admin account can leave out the email address and the phone number. */
  email?: string | undefined;
  phone?: string | undefined;
  password: string;
}

/** Show the code once. Nothing changes before "finish" succeeds, so a closed page is safe. */
export interface NewRecoveryCode {
  code: string;
  /** The person has saved the code. */
  finish: () => Promise<void>;
}

export interface NewSignUp extends NewRecoveryCode {
  /** Makes the account too, and the server remembers that no code was saved. */
  skip: () => Promise<void>;
}

interface NewLogin {
  registrationRecord: string;
  encryptedShare1: string;
}

interface NewPassword {
  registrationRecord: string;
  exportKey: string;
}

/** Runs OPAQUE registration. "ask" sends the requests to the right route and returns the reply. */
async function registerPassword<Reply extends { registrationResponses: ForEach<string> }>(
  password: string,
  kinds: LoginKind[],
  ask: (registrationRequests: ForEach<string>) => Promise<Reply>,
): Promise<{ passwords: ForEach<NewPassword>; reply: Reply }> {
  try {
    const states: ForEach<string> = {};
    const requests: ForEach<string> = {};
    for (const kind of kinds) {
      const started = await passwordStep("startRegistration", { password });
      states[kind] = started.clientRegistrationState;
      requests[kind] = started.registrationRequest;
    }
    const reply = await ask(requests);
    const passwords: ForEach<NewPassword> = {};
    for (const kind of kinds) {
      const { registrationRecord, exportKey } = await passwordStep("finishRegistration", {
        clientRegistrationState: states[kind] ?? "",
        registrationResponse: reply.registrationResponses[kind] ?? "",
        password,
        keyStretching: KEY_STRETCHING,
      });
      passwords[kind] = { registrationRecord, exportKey };
    }
    return { passwords, reply };
  } finally {
    endPasswordSteps();
  }
}

/** Encrypts the same share once for each login record, because each has its own key. */
async function newLogins(
  passwords: ForEach<NewPassword>,
  userId: string,
  share1: Bytes,
): Promise<ForEach<NewLogin>> {
  const logins: ForEach<NewLogin> = {};
  for (const [kind, { registrationRecord, exportKey }] of Object.entries(passwords)) {
    const encryptedShare1 = await encryptRecord("share-1", fromBase64Url(exportKey), userId, share1);
    logins[kind as LoginKind] = {
      registrationRecord,
      encryptedShare1: toBase64Url(encryptedShare1),
    };
  }
  return logins;
}

interface ProtectedShares {
  code: string;
  proof: Bytes;
  body: { logins: ForEach<NewLogin>; share2: string; recoveryProofHash: string };
}

async function protectMasterKey(
  masterKey: Bytes,
  passwords: ForEach<NewPassword>,
  userId: string,
): Promise<ProtectedShares> {
  const { share1, share2, share3 } = await splitMasterKey(masterKey);
  const proof = await recoveryProof(share3);
  return {
    code: await encodeRecoveryCode(share3),
    proof,
    body: {
      logins: await newLogins(passwords, userId, share1),
      share2: toBase64Url(share2),
      recoveryProofHash: toBase64Url(await sha256(proof)),
    },
  };
}

/** The names that have a value. */
function kindsOf(names: { [kind in LoginKind]?: string | null | undefined }): LoginKind[] {
  return (["username", "email", "phone"] as const).filter((kind) => names[kind]);
}

export async function isSignUpOpen(): Promise<boolean> {
  return (await getJson<{ open: boolean }>("/signup")).open;
}

/** Without an invite, this works only while sign-up is open. */
export async function signUp({ password, ...details }: NewAccount): Promise<NewSignUp> {
  const { passwords, reply } = await registerPassword(
    password,
    kindsOf(details),
    (registrationRequests) =>
      postJson<{
        signUpToken: string;
        userId: string;
        username: string;
        registrationResponses: ForEach<string>;
      }>("/signup/start", { ...details, registrationRequests }),
  );

  const { userId } = reply;
  const masterKey = createMasterKey();
  const { keyPair, privateKeyBytes } = await createKeyPair();
  const encryptedPrivateKey = await encryptRecord("private-key", masterKey, userId, privateKeyBytes);
  const { code, proof, body } = await protectMasterKey(masterKey, passwords, userId);
  const account = {
    signUpToken: reply.signUpToken,
    publicKey: toBase64Url(await exportPublicKey(keyPair.publicKey)),
    encryptedPrivateKey: toBase64Url(encryptedPrivateKey),
    ...body,
  };
  let isRetry = false;
  const create = async (codeSaved: boolean) => {
    try {
      await postJson("/signup/finish", account);
    } catch (error) {
      // The first try can have arrived although its answer was lost. Then only the last step is left.
      const mayExist = isRetry && error instanceof ApiError && error.code === "sign_up_expired";
      isRetry = true;
      if (!mayExist) throw error;
    }
    isRetry = true;
    await postJson("/signup/activate", {
      username: reply.username,
      recoveryProof: toBase64Url(proof),
      codeSaved,
    });
  };
  return { code, finish: () => create(true), skip: () => create(false) };
}

/** Proves the password without sending it. The server still has to check the last message. */
async function provePassword(loginName: string, password: string) {
  try {
    const { clientLoginState, startLoginRequest } = await passwordStep("startLogin", { password });
    const { loginId, loginResponse } = await postJson<{ loginId: string; loginResponse: string }>(
      "/login/start",
      { loginName, loginRequest: startLoginRequest },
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

/** The name can be a user ID, an email address or a phone number. */
export async function logIn(loginName: string, password: string): Promise<Session> {
  const { loginId, loginFinish, exportKey } = await provePassword(loginName, password);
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
    // The page keeps these two keys and not the master key.
    knownKeysKey: await recordKey("known-keys", masterKey, userId),
    folderKey: await recordKey("folder", masterKey, userId),
  });
}

interface ChangeStarted {
  changeToken: string;
  registrationResponses: ForEach<string>;
  encryptedShare1: string;
}

/**
 * Proves the current password and gets new login records for the given names, with the same
 * or a new password. The result also has the share that the current password opens.
 */
async function startChange<Reply extends ChangeStarted = ChangeStarted>(
  { userId, username }: Session,
  currentPassword: string,
  newPassword: string,
  kinds: LoginKind[],
  path: string,
  details: object = {},
): Promise<{ passwords: ForEach<NewPassword>; reply: Reply; share1: Bytes }> {
  const { loginId, loginFinish, exportKey } = await provePassword(username, currentPassword);
  const { passwords, reply } = await registerPassword(newPassword, kinds, (registrationRequests) =>
    postJson<Reply>(`${path}/start`, { loginId, loginFinish, ...details, registrationRequests }),
  );
  const share1 = await decryptRecord(
    "share-1",
    fromBase64Url(exportKey),
    userId,
    fromBase64Url(reply.encryptedShare1),
  );
  return { passwords, reply, share1 };
}

async function kindsOfAccount(session: Session): Promise<LoginKind[]> {
  const { email, phone } = await session.account();
  return kindsOf({ username: session.username, email, phone });
}

/** The recovery code stays the same. All other sessions of this user end. */
export async function changePassword(
  session: Session,
  currentPassword: string,
  newPassword: string,
): Promise<void> {
  const kinds = await kindsOfAccount(session);
  const { passwords, reply, share1 } = await startChange(
    session,
    currentPassword,
    newPassword,
    kinds,
    "/password",
  );
  await postJson("/password/finish", {
    changeToken: reply.changeToken,
    logins: await newLogins(passwords, session.userId, share1),
  });
}

/**
 * Splits the same master key again, so the old code no longer fits. The password, the keys and
 * the files stay the same.
 */
export async function createRecoveryCode(
  session: Session,
  password: string,
): Promise<NewRecoveryCode> {
  const { userId } = session;
  const path = "/account/recovery-code";
  const kinds = await kindsOfAccount(session);
  const { passwords, reply, share1 } = await startChange<
    ChangeStarted & { encryptedPrivateKey: string; share2: string }
  >(session, password, password, kinds, path);
  const { masterKey } = await unlockAccount(
    [share1, fromBase64Url(reply.share2)],
    userId,
    fromBase64Url(reply.encryptedPrivateKey),
  );
  const { code, body } = await protectMasterKey(masterKey, passwords, userId);
  return {
    code,
    finish: () => postJson(`${path}/finish`, { changeToken: reply.changeToken, ...body }),
  };
}

/** Changes the email address, the phone number or both. */
export async function changeContact(
  session: Session,
  password: string,
  contact: { email?: string; phone?: string },
): Promise<void> {
  const path = "/account/contact";
  const { passwords, reply, share1 } = await startChange(
    session,
    password,
    password,
    kindsOf(contact),
    path,
    contact,
  );
  await postJson(`${path}/finish`, {
    changeToken: reply.changeToken,
    logins: await newLogins(passwords, session.userId, share1),
  });
}

/** Makes a code that creates one admin account. An open page alone is not enough for this. */
export async function inviteAdmin(session: Session, password: string): Promise<NewInvite> {
  const { loginId, loginFinish } = await provePassword(session.username, password);
  return session.admin.createAdminInvite({ loginId, loginFinish });
}

/** Deletes everything of this user. Nobody can undo it. */
export async function deleteAccount(session: Session, password: string): Promise<void> {
  const { loginId, loginFinish } = await provePassword(session.username, password);
  await postJson("/account/delete", { loginId, loginFinish });
  session.close();
}

export interface Recovery {
  username: string;
  setPassword: (newPassword: string) => Promise<NewRecoveryCode>;
}

/** Checks the code. The returned function sets the new password. */
export async function recover(
  loginName: string,
  recoveryCode: string,
): Promise<Recovery> {
  const share3 = await decodeRecoveryCode(recoveryCode);
  const reply = await postJson<{
    recoveryToken: string;
    userId: string;
    encryptedPrivateKey: string;
    share2: string;
    username: string;
    loginKinds: LoginKind[];
  }>("/recovery/start", { loginName, recoveryProof: toBase64Url(await recoveryProof(share3)) });
  const { recoveryToken, userId, encryptedPrivateKey, share2, username, loginKinds } = reply;
  const { masterKey } = await unlockAccount(
    [fromBase64Url(share2), share3],
    userId,
    fromBase64Url(encryptedPrivateKey),
  );

  const setPassword = async (newPassword: string) => {
    const { passwords } = await registerPassword(newPassword, loginKinds, (registrationRequests) =>
      postJson<{ registrationResponses: ForEach<string> }>("/recovery/password", {
        recoveryToken,
        registrationRequests,
      }),
    );
    const { code, body } = await protectMasterKey(masterKey, passwords, userId);
    return { code, finish: () => postJson("/recovery/finish", { recoveryToken, ...body }) };
  };
  return { username, setPassword };
}
