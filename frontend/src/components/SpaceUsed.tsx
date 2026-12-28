import { formatSize } from "../format";

export function SpaceUsed({ used, limit }: { used: number; limit: number }) {
  return (
    <>
      <progress max={limit || 1} value={Math.min(used, limit || 1)} aria-label="Space used" />
      <span className="quiet">
        {formatSize(used)} of {formatSize(limit)}
      </span>
    </>
  );
}
