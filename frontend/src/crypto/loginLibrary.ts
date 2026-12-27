import * as opaque from "@serenity-kit/opaque";

/** Runs one real step, because loading alone does not prove that the library works. */
export async function checkLoginLibrary(): Promise<void> {
  await opaque.ready;
  opaque.client.startRegistration({ password: crypto.randomUUID() });
}
