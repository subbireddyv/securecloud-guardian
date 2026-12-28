import type { ListedFile } from "./api";
import { count } from "./format";
import {
  fileSafety,
  nameList,
  NODES,
  NODES_TO_READ,
  NODES_TO_SAVE,
  nodesUp,
  type HealthState,
} from "./nodes";

interface Warning {
  title: string;
  text: string;
}

/** What is wrong, and if the files are safe. Uses the node health and the recorded pieces. */
export function findWarning(health: HealthState, files: ListedFile[]): Warning | undefined {
  if (health === "loading") return undefined;
  const up = nodesUp(health);
  if (!up || typeof health === "string") {
    return {
      title: "The server cannot be reached",
      text: "Your files are not changed by this. The page checks again every 10 seconds.",
    };
  }
  const down = NODES.filter((node) => !up.includes(node));
  const reachable = files.map((file) => fileSafety(file.missingPieces, up).reachable);
  const closed = reachable.filter((pieces) => pieces < NODES_TO_READ).length;
  if (down.length) {
    const title = `${nameList(down)} ${down.length === 1 ? "is" : "are"} down`;
    const saving = up.length < NODES_TO_SAVE ? " Uploads wait until 4 nodes are up." : " You can still upload.";
    if (closed) {
      const which = closed === files.length ? "Your files" : `${String(closed)} of your ${count(files.length, "file")}`;
      return { title, text: `${which} cannot be opened until more nodes are back.${saving}` };
    }
    const spare = reachable.includes(NODES_TO_READ) ? " No spare piece is left until a node is back." : "";
    const safe = files.length
      ? `Your files are safe. The other nodes have enough pieces to open each one.${spare}`
      : "";
    return { title, text: safe + saving };
  }
  if (health.status === "down") {
    return {
      title: "Part of the server is down",
      text: "All nodes are up, but the app cannot work right now. Your stored pieces are not changed by this.",
    };
  }
  const incomplete = files.filter((file) => file.missingPieces.length).length;
  if (!incomplete) return undefined;
  return {
    title: `${count(incomplete, "file")} without all 5 pieces`,
    text: `${incomplete === 1 ? "It" : "They"} can be opened if 3 pieces are left. The person who runs the server can add the rest with a repair.`,
  };
}
