import type { Actions, Call, Reply } from "./passwordWorker";

const waiting = new Map<number, { resolve: (value: unknown) => void; reject: (e: Error) => void }>();
let worker: Worker | undefined;
let lastId = 0;

function failAll(): void {
  for (const { reject } of waiting.values()) reject(new Error("The login library did not start"));
  waiting.clear();
  worker?.terminate();
  worker = undefined;
}

function startWorker(): Worker {
  const started = new Worker(new URL("./passwordWorker.ts", import.meta.url), { type: "module" });
  started.addEventListener("message", (event: MessageEvent<Reply>) => {
    const { id, result, failed } = event.data;
    const call = waiting.get(id);
    waiting.delete(id);
    if (failed) call?.reject(new Error("A password step failed"));
    else call?.resolve(result);
  });
  started.addEventListener("error", failAll);
  return started;
}

/** Ends the worker, and with it the memory that held the password. */
export function endPasswordSteps(): void {
  if (waiting.size === 0) {
    worker?.terminate();
    worker = undefined;
  }
}

/** Runs one step of the login library in the worker. */
export async function passwordStep<Name extends keyof Actions>(
  action: Name,
  input: Parameters<Actions[Name]>[0],
): Promise<ReturnType<Actions[Name]>> {
  worker ??= startWorker();
  const active = worker;
  lastId += 1;
  const id = lastId;
  return new Promise((resolve, reject) => {
    waiting.set(id, { resolve: resolve as (value: unknown) => void, reject });
    active.postMessage({ id, action, input } satisfies Call);
  });
}
