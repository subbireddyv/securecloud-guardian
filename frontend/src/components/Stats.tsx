import type { Account, ListedFile } from "../api";
import { formatSize } from "../format";
import { fileSafety, NODES_TO_READ, nodesUp, type HealthState } from "../nodes";
import { NodesStat } from "./NodesStat";
import { SpaceUsed } from "./SpaceUsed";
import { Counter, Stat } from "./Stat";

function openable(files: ListedFile[], up: string[] | undefined): string {
  if (!files.length) return "Nothing stored yet";
  if (!up) return "The nodes did not answer";
  const closed = files.filter(
    ({ opened, missingPieces }) => !opened || fileSafety(missingPieces, up).reachable < NODES_TO_READ,
  ).length;
  return closed ? `${String(closed)} cannot be opened now` : "All can be opened";
}

interface StatsProps {
  files: ListedFile[] | undefined;
  account: Account | undefined;
  health: HealthState;
}

export function Stats({ files, account, health }: StatsProps) {
  return (
    <ul className="stats">
      <Stat name="Files" value={files && <Counter value={files.length} />}>
        <span className="quiet">{files && openable(files, nodesUp(health))}</span>
      </Stat>
      <Stat name="Space used" value={account && <Counter value={account.usedBytes} show={formatSize} />}>
        {account && <SpaceUsed used={account.usedBytes} limit={account.limitBytes} />}
      </Stat>
      <NodesStat health={health} />
    </ul>
  );
}
