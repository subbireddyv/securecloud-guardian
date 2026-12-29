import { NODES, nodeName, nodeState } from "../nodes";
import type { Upload } from "../uploads";
import { BeamField, type BeamLine } from "./BeamField";
import { PadlockIcon, PageIcon } from "./pictures";

interface UploadPictureProps {
  upload: Upload | undefined;
  up: string[] | undefined;
}

/**
 * Every beam and bar follows the real upload. A beam moves to the lock while this browser
 * encrypts a part, and to the nodes while that part is on its way. A bar grows when its node
 * has confirmed a piece.
 */
export function UploadPicture({ upload, up }: UploadPictureProps) {
  const { chunks = 0, locked = 0, stored = 0, piecesOn = {} } = upload?.progress ?? {};
  const working = upload?.state === "working";
  const sending = working && locked > stored;
  const locking = working && !sending && (locked < chunks || !chunks);
  const look = !upload ? "is-idle" : locking && locked === 0 ? "is-open" : "";
  const nodes = NODES.map((node) => {
    const pieces = piecesOn[node] ?? 0;
    const isDown = nodeState(node, up) === "down" || pieces < stored;
    return { node, pieces, isDown };
  });
  const lines: BeamLine[] = [
    { from: "file", to: "lock", ...(locking ? { state: "moving", parcel: "page" } : { state: "still" }) },
    ...nodes.map(({ node, isDown }): BeamLine => ({
      from: "lock",
      to: node,
      ...(isDown ? { state: "broken" } : sending ? { state: "moving", parcel: "piece" } : { state: "still" }),
    })),
  ];
  return (
    <BeamField lines={lines} className={`upload-picture ${look}`} aria-hidden="true">
      <div className="upload-file" data-point="file">
        <PageIcon />
      </div>
      <div className="upload-lock" data-point="lock">
        <PadlockIcon />
        {upload?.state === "saved" && <span key={upload.id} className="upload-done" />}
      </div>
      <ul>
        {nodes.map(({ node, pieces, isDown }) => (
          <li key={node} className={isDown ? "is-down" : ""}>
            <progress data-point={node} max={chunks || 1} value={pieces} />
            <span>
              {nodeName(node)}
              {isDown && (pieces < stored ? ", missed" : ", down")}
            </span>
          </li>
        ))}
      </ul>
    </BeamField>
  );
}
