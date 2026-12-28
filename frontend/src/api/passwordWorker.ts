/** Runs the password steps away from the page, because Argon2id takes long enough to freeze it. */
import * as opaque from "@serenity-kit/opaque";

const actions = {
  startLogin: opaque.client.startLogin,
  finishLogin: opaque.client.finishLogin,
  startRegistration: opaque.client.startRegistration,
  finishRegistration: opaque.client.finishRegistration,
};

export type Actions = typeof actions;

export interface Call {
  id: number;
  action: keyof Actions;
  input: unknown;
}

export interface Reply {
  id: number;
  result?: unknown;
  failed?: boolean;
}

self.addEventListener("message", (event: MessageEvent<Call>) => {
  const { id, action, input } = event.data;
  opaque.ready
    .then(() => (actions[action] as (value: unknown) => unknown)(input))
    .then(
      (result) => {
        self.postMessage({ id, result } satisfies Reply);
      },
      () => {
        // The error is not passed on, because its text could hold part of the input.
        self.postMessage({ id, failed: true } satisfies Reply);
      },
    );
});
