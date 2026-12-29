import type { Bytes } from "../../src/crypto/bytes";
import type { User } from "./state";

export class Refusal extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

export const notFound = () => new Refusal(404, "not_found");
export const now = () => new Date().toISOString();

export interface Call {
  /** The parts of the path that the route leaves open. */
  ids: string[];
  query: URLSearchParams;
  body: Record<string, unknown>;
  bytes: Bytes;
}

export type Reply = object | undefined;

/** For people without a login. */
export type GuestRoute = [method: string, path: RegExp, answer: (call: Call) => Reply | Promise<Reply>];

/** "member" is every logged-in person. */
export type Route = [
  method: string,
  path: RegExp,
  who: "member" | "user" | "admin",
  answer: (call: Call, caller: User) => Reply | Promise<Reply>,
];

/** Gives back what was put in, once, for a token that nobody can guess. */
export class SingleUse<T> {
  readonly #items = new Map<string, T>();

  add(item: T): string {
    const token = crypto.randomUUID();
    this.#items.set(token, item);
    return token;
  }

  peek(token: unknown): T | undefined {
    return this.#items.get(String(token));
  }

  take(token: unknown): T | undefined {
    const item = this.peek(token);
    this.#items.delete(String(token));
    return item;
  }
}
