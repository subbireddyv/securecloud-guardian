import type { Health } from "./health";

export const NODES = ["node1", "node2", "node3", "node4", "node5"];
export const NODES_TO_READ = 3;
export const NODES_TO_SAVE = 4;

export type HealthState = Health | "loading" | "unreachable";

/** The nodes that answered the last health check, or undefined if there is no answer. */
export function nodesUp(health: HealthState): string[] | undefined {
  if (typeof health === "string") return undefined;
  return NODES.filter((node) => health.services[node] === "up");
}

export type PieceState = "ready" | "down" | "missing";

export interface FileSafety {
  /** In the order of the nodes. A node counts as missing if any part of the file lacks its piece. */
  pieces: PieceState[];
  /** Good pieces within reach, for the part of the file that has the fewest. */
  reachable: number;
  /** The same count if every node were up. */
  stored: number;
}

export function fileSafety(missingPieces: string[][], up: string[]): FileSafety {
  const cases = missingPieces.length ? missingPieces : [[]];
  const counts = cases.map((missing) => up.filter((node) => !missing.includes(node)).length);
  return {
    pieces: NODES.map((node) => {
      if (missingPieces.some((missing) => missing.includes(node))) return "missing";
      return up.includes(node) ? "ready" : "down";
    }),
    reachable: Math.min(...counts),
    stored: Math.min(...cases.map((missing) => NODES.length - missing.length)),
  };
}

export type NodeState = "up" | "down" | "unknown";

export function nodeState(node: string, up: string[] | undefined): NodeState {
  if (!up) return "unknown";
  return up.includes(node) ? "up" : "down";
}

export const STATE_NAMES = { up: "Up", down: "Down", unknown: "Unknown" };

export function nodeName(node: string): string {
  return node.replace(/^node(\d+)$/, "Node $1");
}

export function nameList(nodes: string[]): string {
  const names = nodes.map(nodeName);
  const last = names.pop() ?? "";
  return names.length ? `${names.join(", ")} and ${last}` : last;
}
