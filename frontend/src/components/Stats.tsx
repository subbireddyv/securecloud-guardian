import type { ReactNode } from "react";

import type { ListedFile, Session } from "../api";
import { formatSize } from "../format";
import { fileSafety, nameList, NODES, NODES_TO_READ, nodesUp, nodeState, type HealthState } from "../nodes";
import { Skeleton } from "./Skeleton";

/** The server allows this much encrypted data for each user. */
const STORAGE_LIMIT = 2 * 1024 ** 3;

function Stat({ name, value, children }: { name: string; value: ReactNode; children: ReactNode }) {
  return (
    <li className="panel stat">
      <span className="stat-name">{name}</span>
      <strong>{value ?? <Skeleton className="is-number" />}</strong>
      {children}
    </li>
  );
}

function openable(files: ListedFile[], up: string[] | undefined): string {
  if (!files.length) return "Nothing stored yet";
  if (!up) return "The nodes did not answer";
  const closed = files.filter(
    ({ opened, missingPieces }) => !opened || fileSafety(missingPieces, up).reachable < NODES_TO_READ,
  ).length;
  return closed ? `${String(closed)} cannot be opened now` : "All can be opened";
}

interface StatsProps {
  session: Session;
  files: ListedFile[] | undefined;
  health: HealthState;
}

export function Stats({ session, files, health }: StatsProps) {
  const up = nodesUp(health);
  const down = NODES.filter((node) => up && !up.includes(node));
  const used = files
    ?.filter(({ senderId }) => senderId === session.userId)
    .reduce((sum, { size }) => sum + size, 0);
  return (
    <ul className="stats">
      {session.role !== "admin" && (
        <Stat name="Files" value={files?.length}>
          <span className="quiet">{files && openable(files, up)}</span>
        </Stat>
      )}
      {session.role === "sender" && (
        <Stat name="Space used" value={used === undefined ? undefined : formatSize(used)}>
          <progress max={STORAGE_LIMIT} value={used ?? 0} aria-label="Space used" />
          <span className="quiet">Your saved files, of {formatSize(STORAGE_LIMIT)}</span>
        </Stat>
      )}
      <Stat
        name="Storage nodes"
        value={up ? `${String(up.length)} of 5 up` : health === "loading" ? undefined : "Unknown"}
      >
        <span className="node-bars" aria-hidden="true">
          {NODES.map((node) => (
            <span key={node} className={`is-${nodeState(node, up)}`} />
          ))}
        </span>
        <span className="quiet">
          {up && (down.length ? `${nameList(down)} ${down.length === 1 ? "is" : "are"} down` : "All nodes answer")}
        </span>
      </Stat>
    </ul>
  );
}
