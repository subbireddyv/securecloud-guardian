import { randomBytes } from "node:crypto";
import { chown, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

import * as opaque from "@serenity-kit/opaque";

export const NODE_NAMES = ["node1", "node2", "node3", "node4", "node5"];

// User IDs of the programs that read each volume. They match the Dockerfiles.
const READER = { db: 999, backend: 10001, auth: 1000, node: 10002, activity: 10003 };

interface SecretFile {
  volume: string;
  name: string;
  value: string;
  reader: number;
  /** Secrets that came with a later version. An older installation gets them all at once. */
  addedLater?: string;
}

function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export async function planSecrets(): Promise<SecretFile[]> {
  await opaque.ready;
  const ownerPassword = newToken();
  const appPassword = newToken();
  const files: SecretFile[] = [
    { volume: "db", name: "admin_password", value: newToken(), reader: READER.db },
    { volume: "db", name: "owner_password", value: ownerPassword, reader: READER.db },
    { volume: "db", name: "app_password", value: appPassword, reader: READER.db },
    { volume: "migrate", name: "owner_password", value: ownerPassword, reader: READER.backend },
    { volume: "backend", name: "app_password", value: appPassword, reader: READER.backend },
    {
      volume: "auth",
      name: "opaque_setup",
      value: opaque.server.createSetup(),
      reader: READER.auth,
    },
  ];
  const activityPassword = newToken();
  const addedLater = "activity";
  files.push(
    { volume: "db", name: "activity_password", value: activityPassword, reader: READER.db, addedLater },
    {
      volume: "activity",
      name: "activity_password",
      value: activityPassword,
      reader: READER.activity,
      addedLater,
    },
  );
  files.push({
    volume: "backend",
    name: "deleted_name_key",
    value: newToken(),
    reader: READER.backend,
    addedLater: "deleted names",
  });
  for (const node of NODE_NAMES) {
    const value = newToken();
    files.push({ volume: node, name: "node_token", value, reader: READER.node });
    files.push({ volume: "backend", name: `${node}_token`, value, reader: READER.backend });
  }
  return files;
}

async function hasContent(path: string): Promise<boolean> {
  try {
    return (await stat(path)).size > 0;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function createSecrets(root: string): Promise<"created" | "added" | "kept"> {
  const files = await planSecrets();
  const paths = files.map((file) => join(root, file.volume, file.name));
  const present = await Promise.all(paths.map(hasContent));

  if (present.every(Boolean)) return "kept";
  // A group from a later version may be missing, but only as a whole.
  const isNewGroup = ({ addedLater }: SecretFile) =>
    addedLater !== undefined &&
    files.every((file, i) => file.addedLater !== addedLater || !present[i]);
  const missing = files
    .filter((file, i) => !present[i] && !isNewGroup(file))
    .map((file) => `${file.volume}/${file.name}`);
  const isFirstStart = !present.some(Boolean);
  if (missing.length > 0 && !isFirstStart) {
    throw new Error(
      `Some secrets are missing: ${missing.join(", ")}. ` +
        "New ones would not match the existing data, so nothing was changed.",
    );
  }

  const isRoot = process.getuid?.() === 0;
  for (const [i, file] of files.entries()) {
    if (present[i]) continue;
    const path = paths[i] as string;
    await writeFile(path, file.value, { mode: 0o400 });
    if (isRoot) await chown(path, file.reader, file.reader);
  }
  return isFirstStart ? "created" : "added";
}
