/**
 * Sign-up, login, recovery and the account page. The same steps and refusals as in the
 * backend, with the real OPAQUE library. The password never reaches this part either.
 */
import * as opaque from "@serenity-kit/opaque";

import { fromBase64Url, toBase64Url } from "../../src/api/encoding";
import { randomBytes, sha256, utf8 } from "../../src/crypto/bytes";
import { cleanEmail, cleanPersonName, cleanPhone, cleanUsername } from "../../src/personalDetails";
import { detailsKeys } from "./details";
import { now, Refusal, SingleUse, type Call, type GuestRoute, type Route } from "./routes";
import type { DemoServer } from "./server";
import type { Details, Login, LoginKind, User } from "./state";

const SESSION_SECONDS = 12 * 60 * 60;
/** Slow on purpose. Somebody who copies the stored data can only try one name after another. */
const NAME_HASH_ROUNDS = 600_000;

type Hashes = Partial<Record<LoginKind, string>>;

interface SignUp extends Details {
  id: string;
  username: string;
  role: User["role"];
  hashes: Hashes;
  inviteId: string | undefined;
}

const hashOf = async (value: unknown) => toBase64Url(await sha256(fromBase64Url(String(value))));

export class Accounts {
  readonly #server: DemoServer;
  readonly #logins = new SingleUse<{ state: string; user: User | undefined; record: string | undefined }>();
  readonly #signUps = new SingleUse<SignUp>();
  readonly #recoveries = new SingleUse<{ user: User; proofHash: string }>();
  readonly #changes = new SingleUse<{ user: User; hashes: Hashes; details: Details | undefined }>();
  readonly #codeChanges = new SingleUse<{ user: User; hashes: Hashes; record: string }>();

  constructor(server: DemoServer) {
    this.#server = server;
  }

  async #hashName(name: string): Promise<string> {
    const key = await crypto.subtle.importKey("raw", utf8(name), "PBKDF2", false, ["deriveBits"]);
    const salt = this.#server.data.nameSalt;
    const params = { name: "PBKDF2", hash: "SHA-256", salt, iterations: NAME_HASH_ROUNDS };
    return toBase64Url(new Uint8Array(await crypto.subtle.deriveBits(params, key, 256)));
  }

  #ownerOf(nameHash: string): User | undefined {
    return [...this.#server.data.users.values()].find(({ logins }) =>
      Object.values(logins).some((login) => login.nameHash === nameHash),
    );
  }

  async #hashNames(names: Partial<Record<LoginKind, string | undefined>>, owner?: User): Promise<Hashes> {
    const hashes: Hashes = {};
    for (const [kind, name] of Object.entries(names) as [LoginKind, string | undefined][]) {
      if (!name) continue;
      const hash = await this.#hashName(name);
      const taken = this.#ownerOf(hash);
      const isSampleName = kind === "username" && this.#server.findUser(name) !== undefined;
      const isDeleted = kind === "username" && this.#server.data.deletedNames.has(hash);
      if ((taken && taken !== owner) || isSampleName || isDeleted) throw new Refusal(409, `${kind}_taken`);
      hashes[kind] = hash;
    }
    return hashes;
  }

  /** The hash stands for the name in OPAQUE too, so a new password needs no readable email. */
  #register(hashes: Hashes, requests: unknown): Hashes {
    const asked = (requests ?? {}) as Hashes;
    if (Object.keys(asked).sort().join() !== Object.keys(hashes).sort().join()) {
      throw new Refusal(400, "bad_request");
    }
    const replies: Hashes = {};
    for (const [kind, userIdentifier] of Object.entries(hashes) as [LoginKind, string][]) {
      replies[kind] = opaque.server.createRegistrationResponse({
        serverSetup: this.#server.data.opaqueSetup,
        userIdentifier,
        registrationRequest: asked[kind] ?? "",
      }).registrationResponse;
    }
    return replies;
  }

  #newLogins(hashes: Hashes, body: Call["body"]): User["logins"] {
    const sent = (body["logins"] ?? {}) as Partial<Record<LoginKind, Omit<Login, "nameHash">>>;
    const logins: User["logins"] = {};
    for (const [kind, nameHash] of Object.entries(hashes) as [LoginKind, string][]) {
      const login = sent[kind];
      if (!login) throw new Refusal(400, "bad_request");
      const { registrationRecord, encryptedShare1 } = login;
      logins[kind] = { nameHash, registrationRecord, encryptedShare1 };
    }
    return logins;
  }

  /** True if the last message of the login proves the password. */
  #finishLogin(state: string, finishLoginRequest: unknown): boolean {
    try {
      opaque.server.finishLogin({
        serverLoginState: state,
        finishLoginRequest: String(finishLoginRequest),
      });
      return true;
    } catch {
      return false;
    }
  }

  /** Needs a new login with the password, so an open page is not enough. */
  checkPassword({ body }: Call, user: User): Login {
    const attempt = this.#logins.take(body["loginId"]);
    const login = Object.values(user.logins).find((one) => one.registrationRecord === attempt?.record);
    if (attempt?.user === user && login && this.#finishLogin(attempt.state, body["loginFinish"])) return login;
    if (attempt?.user) this.#server.record({ actorId: null, action: "login.failed", targetId: attempt.user.id });
    throw new Refusal(403, "password_wrong");
  }

  /** Everybody uses the demo admin, so nobody may change it. */
  #refuseDemoAdmin(user: User): void {
    if (user.id === this.#server.data.adminId) throw new Refusal(403, "not_allowed");
  }

  async readDetails(user: User): Promise<Details> {
    if (user.madeUpDetails) return user.madeUpDetails;
    if (user.encryptedDetails) return detailsKeys.open(user.id, user.encryptedDetails);
    throw new Error("This user has no details");
  }

  async #startSignUp({ body }: Call) {
    const { data } = this.#server;
    const token = body["inviteToken"];
    const tokenHash = typeof token === "string" ? toBase64Url(await sha256(utf8(token))) : undefined;
    const invite = [...data.invites.values()].find(
      (one) => one.tokenHash === tokenHash && !one.used && one.expiresAt > now(),
    );
    if (!token && !data.settings.openSignUp) throw new Refusal(403, "invite_needed");
    if (token && !invite) throw new Refusal(403, "invite_not_valid");

    const text = (name: string) => (typeof body[name] === "string" ? body[name] : "");
    const username = cleanUsername(text("username"));
    const firstName = cleanPersonName(text("firstName"));
    const lastName = cleanPersonName(text("lastName"));
    const email = cleanEmail(text("email"));
    const phone = cleanPhone(text("phone"));
    const isWrong = (text("email") && !email) || (text("phone") && !phone);
    if (!username || !firstName || !lastName || isWrong) throw new Refusal(422, "bad_request");
    const role = invite?.role ?? "user";
    if (role !== "admin" && !(email && phone)) throw new Refusal(400, "contact_needed");

    const hashes = await this.#hashNames({ username, email, phone });
    const registrationResponses = this.#register(hashes, body["registrationRequests"]);
    const id = invite?.id ?? crypto.randomUUID();
    const details = { firstName, lastName, email: email ?? null, phone: phone ?? null };
    const signUpToken = this.#signUps.add({ ...details, id, username, role, hashes, inviteId: invite?.id });
    return { signUpToken, userId: id, username, registrationResponses };
  }

  async #finishSignUp({ body }: Call): Promise<undefined> {
    const { data } = this.#server;
    const signUp = this.#signUps.take(body["signUpToken"]);
    if (!signUp) throw new Refusal(403, "sign_up_expired");
    const { id, username, role, hashes, inviteId, firstName, lastName, email, phone } = signUp;
    const invite = inviteId === undefined ? undefined : data.invites.get(inviteId);
    if (inviteId !== undefined && (!invite || invite.used)) throw new Refusal(403, "invite_not_valid");
    if (Object.values(hashes).some((hash) => this.#ownerOf(hash))) throw new Refusal(409, "username_taken");
    const logins = this.#newLogins(hashes, body);
    const encryptedDetails = await detailsKeys.lockNew(id, { firstName, lastName, email, phone });
    if (invite) invite.used = true;
    data.users.set(id, {
      id,
      username,
      role,
      state: "pending",
      createdAt: now(),
      publicKey: String(body["publicKey"]),
      encryptedPrivateKey: String(body["encryptedPrivateKey"]),
      share2: String(body["share2"]),
      recoveryProofHash: String(body["recoveryProofHash"]),
      recoveryCodeSaved: false,
      logins,
      encryptedDetails,
      madeUpDetails: null,
      knownKeys: { version: 0, record: null },
      ownLimitBytes: null,
    });
    this.#server.record({
      actorId: id,
      action: "user.signed_up",
      targetId: id,
      details: { invited: invite ? "yes" : "no" },
    });
    return undefined;
  }

  async #activate({ body }: Call): Promise<undefined> {
    const user = this.#server.findUser(String(body["username"]));
    const proofHash = await hashOf(body["recoveryProof"]);
    if (user?.state !== "pending" || user.recoveryProofHash !== proofHash) {
      throw new Refusal(401, "activation_failed");
    }
    user.state = "active";
    user.recoveryCodeSaved = body["codeSaved"] === true;
    this.#server.record({ actorId: user.id, action: "user.activated", targetId: user.id });
    return undefined;
  }

  async #findLogin(loginName: unknown): Promise<{ hash: string; user: User | undefined; login: Login | undefined }> {
    const typed = String(loginName).trim().toLowerCase();
    const hash = await this.#hashName(typed.startsWith("+") ? typed.replace(/[ ().-]/g, "") : typed);
    const owner = this.#ownerOf(hash);
    const user = owner?.state === "active" ? owner : undefined;
    return { hash, user, login: Object.values(user?.logins ?? {}).find(({ nameHash }) => nameHash === hash) };
  }

  async #startLogin({ body }: Call) {
    const { hash, user, login } = await this.#findLogin(body["loginName"]);
    // Without a record, OPAQUE makes a reply that looks like one for a real user.
    const { serverLoginState, loginResponse } = opaque.server.startLogin({
      serverSetup: this.#server.data.opaqueSetup,
      userIdentifier: hash,
      registrationRecord: login?.registrationRecord ?? null,
      startLoginRequest: String(body["loginRequest"]),
    });
    const attempt = { state: serverLoginState, user, record: login?.registrationRecord };
    return { loginId: this.#logins.add(attempt), loginResponse };
  }

  #logIn({ body }: Call) {
    const attempt = this.#logins.take(body["loginId"]);
    if (!attempt) throw new Refusal(401, "login_failed");
    const { user, state, record } = attempt;
    if (!this.#finishLogin(state, body["loginFinish"])) {
      this.#server.record({ actorId: null, action: "login.failed", targetId: user?.id ?? null });
      throw new Refusal(401, "login_failed");
    }
    // The record is looked up again, because the password can have changed since the start.
    const login = Object.values(user?.logins ?? {}).find((one) => one.registrationRecord === record);
    if (!login || user?.state !== "active") throw new Refusal(401, "login_failed");
    this.#server.startSession(user);
    return {
      userId: user.id,
      username: user.username,
      role: user.role,
      sessionSeconds: SESSION_SECONDS,
      encryptedPrivateKey: user.encryptedPrivateKey,
      encryptedShare1: login.encryptedShare1,
      share2: user.share2,
    };
  }

  async #startRecovery({ body }: Call) {
    const { user } = await this.#findLogin(body["loginName"]);
    const proofHash = await hashOf(body["recoveryProof"]);
    if (!user || user.recoveryProofHash !== proofHash) {
      if (user) this.#server.record({ actorId: null, action: "recovery.failed", targetId: user.id });
      throw new Refusal(401, "recovery_failed");
    }
    this.#server.record({ actorId: user.id, action: "recovery.started", targetId: user.id });
    return {
      recoveryToken: this.#recoveries.add({ user, proofHash }),
      userId: user.id,
      encryptedPrivateKey: user.encryptedPrivateKey,
      share2: user.share2,
      username: user.username,
      loginKinds: Object.keys(user.logins),
    };
  }

  #hashesOf(user: User): Hashes {
    return Object.fromEntries(Object.entries(user.logins).map(([kind, { nameHash }]) => [kind, nameHash]));
  }

  #startNewPassword({ body }: Call) {
    const attempt = this.#recoveries.peek(body["recoveryToken"]);
    if (!attempt) throw new Refusal(401, "recovery_failed");
    const registrationResponses = this.#register(this.#hashesOf(attempt.user), body["registrationRequests"]);
    return { registrationResponses };
  }

  #finishRecovery({ body }: Call): undefined {
    const { user, proofHash } = this.#recoveries.take(body["recoveryToken"]) ?? {};
    // The old hash is checked again, so one code cannot be used for two recoveries.
    if (user?.state !== "active" || user.recoveryProofHash !== proofHash) {
      throw new Refusal(401, "recovery_failed");
    }
    user.logins = this.#newLogins(this.#hashesOf(user), body);
    user.share2 = String(body["share2"]);
    user.recoveryProofHash = String(body["recoveryProofHash"]);
    user.recoveryCodeSaved = true;
    this.#server.endSession();
    this.#server.record({ actorId: user.id, action: "recovery.finished", targetId: user.id });
    return undefined;
  }

  #startPasswordChange(call: Call, user: User) {
    this.#refuseDemoAdmin(user);
    const { encryptedShare1 } = this.checkPassword(call, user);
    const hashes = this.#hashesOf(user);
    const registrationResponses = this.#register(hashes, call.body["registrationRequests"]);
    const changeToken = this.#changes.add({ user, hashes, details: undefined });
    return { changeToken, registrationResponses, encryptedShare1 };
  }

  /** The code is made from new shares, so every login record needs its new first share. */
  #startNewCode(call: Call, user: User) {
    this.#refuseDemoAdmin(user);
    const { encryptedShare1, registrationRecord: record } = this.checkPassword(call, user);
    const hashes = this.#hashesOf(user);
    const registrationResponses = this.#register(hashes, call.body["registrationRequests"]);
    const changeToken = this.#codeChanges.add({ user, hashes, record });
    const { encryptedPrivateKey, share2 } = user;
    return { changeToken, registrationResponses, encryptedShare1, encryptedPrivateKey, share2 };
  }

  #finishNewCode({ body }: Call, user: User): undefined {
    const change = this.#codeChanges.take(body["changeToken"]);
    // Fails if the password, the code or a name was changed since the first step.
    const isSame =
      change?.user === user &&
      Object.values(user.logins).some(({ registrationRecord }) => registrationRecord === change.record) &&
      JSON.stringify(this.#hashesOf(user)) === JSON.stringify(change.hashes);
    if (!isSame) throw new Refusal(403, "recovery_code_expired");
    user.logins = this.#newLogins(change.hashes, body);
    user.share2 = String(body["share2"]);
    user.recoveryProofHash = String(body["recoveryProofHash"]);
    user.recoveryCodeSaved = true;
    this.#server.record({ actorId: user.id, action: "recovery.code_changed", targetId: user.id });
    return undefined;
  }

  async #startContactChange(call: Call, user: User) {
    this.#refuseDemoAdmin(user);
    const { encryptedShare1 } = this.checkPassword(call, user);
    const { body } = call;
    const email = body["email"] === undefined ? undefined : cleanEmail(String(body["email"]));
    const phone = body["phone"] === undefined ? undefined : cleanPhone(String(body["phone"]));
    if (!email && !phone) throw new Refusal(422, "bad_request");
    const hashes = await this.#hashNames({ email, phone }, user);
    const registrationResponses = this.#register(hashes, body["registrationRequests"]);
    const old = await this.readDetails(user);
    const details = { ...old, email: email ?? old.email, phone: phone ?? old.phone };
    const changeToken = this.#changes.add({ user, hashes, details });
    return { changeToken, registrationResponses, encryptedShare1 };
  }

  async #finishChange({ body }: Call, user: User, action: string): Promise<undefined> {
    const change = this.#changes.take(body["changeToken"]);
    if (change?.user !== user) throw new Refusal(403, "password_wrong");
    const logins = this.#newLogins(change.hashes, body);
    if (change.details) user.encryptedDetails = await detailsKeys.lock(user.id, change.details);
    user.logins = { ...user.logins, ...logins };
    this.#server.record({ actorId: user.id, action, targetId: user.id });
    return undefined;
  }

  async #changeName({ body }: Call, user: User): Promise<undefined> {
    this.#refuseDemoAdmin(user);
    const firstName = cleanPersonName(String(body["firstName"]));
    const lastName = cleanPersonName(String(body["lastName"]));
    if (!firstName || !lastName) throw new Refusal(422, "bad_request");
    const details = { ...(await this.readDetails(user)), firstName, lastName };
    user.encryptedDetails = await detailsKeys.lock(user.id, details);
    this.#server.record({ actorId: user.id, action: "account.name_changed", targetId: user.id });
    return undefined;
  }

  async #deleteAccount(call: Call, user: User): Promise<undefined> {
    this.#refuseDemoAdmin(user);
    this.checkPassword(call, user);
    const { data } = this.#server;
    const owned = [...data.files.values()].filter(({ ownerId }) => ownerId === user.id);
    for (const file of data.files.values()) file.keys.delete(user.id);
    if (user.logins.username) data.deletedNames.add(user.logins.username.nameHash);
    data.invites.delete(user.id);
    data.users.delete(user.id);
    await this.#server.deleteFiles(owned);
    this.#server.endSession();
    this.#server.record({ actorId: user.id, action: "account.deleted", targetId: user.id });
    return undefined;
  }

  readonly guestRoutes: GuestRoute[] = [
    ["GET", /^\/signup$/, () => ({ open: this.#server.data.settings.openSignUp })],
    ["POST", /^\/signup\/start$/, (call) => this.#startSignUp(call)],
    ["POST", /^\/signup\/finish$/, (call) => this.#finishSignUp(call)],
    ["POST", /^\/signup\/activate$/, (call) => this.#activate(call)],
    ["POST", /^\/login\/start$/, (call) => this.#startLogin(call)],
    ["POST", /^\/login\/finish$/, (call) => this.#logIn(call)],
    ["POST", /^\/recovery\/start$/, (call) => this.#startRecovery(call)],
    ["POST", /^\/recovery\/password$/, (call) => this.#startNewPassword(call)],
    ["POST", /^\/recovery\/finish$/, (call) => this.#finishRecovery(call)],
  ];

  readonly routes: Route[] = [
    ["POST", /^\/password\/start$/, "member", (call, user) => this.#startPasswordChange(call, user)],
    ["POST", /^\/password\/finish$/, "member", (call, user) =>
      this.#finishChange(call, user, "password.changed")],
    ["POST", /^\/account\/recovery-code\/start$/, "member", (call, user) => this.#startNewCode(call, user)],
    ["POST", /^\/account\/recovery-code\/finish$/, "member", (call, user) => this.#finishNewCode(call, user)],
    ["PUT", /^\/account\/name$/, "member", (call, user) => this.#changeName(call, user)],
    ["POST", /^\/account\/contact\/start$/, "member", (call, user) => this.#startContactChange(call, user)],
    ["POST", /^\/account\/contact\/finish$/, "member", (call, user) =>
      this.#finishChange(call, user, "account.contact_changed")],
    ["POST", /^\/account\/delete$/, "member", (call, user) => this.#deleteAccount(call, user)],
    ["POST", /^\/logout$/, "member", (_, user) => {
      this.#server.record({ actorId: user.id, action: "logout", targetId: user.id });
      this.#server.endSession();
      return undefined;
    }],
  ];
}

/** New keys for the login server, and the salt for the names. */
export async function newSecrets() {
  await opaque.ready;
  return { opaqueSetup: opaque.server.createSetup(), nameSalt: randomBytes(32) };
}
