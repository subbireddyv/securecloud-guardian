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
  const nodes = NODES.map((node) => {
    const pieces = piecesOn[node] ?? 0;
    const isDown = nodeState(node, up) === "down" || pieces < stored;
    return { node, pieces, isDown };
  });
  const lines: BeamLine[] = [
    { from: "file", to: "lock", state: working && !sending && (locked < chunks || !chunks) ? "moving" : "still" },
    ...nodes.map(({ node, isDown }): BeamLine => ({
      from: "lock",
      to: node,
      state: isDown ? "broken" : sending ? "moving" : "still",
    })),
  ];
  return (
    <BeamField lines={lines} className={`upload-picture ${upload ? "" : "is-idle"}`} aria-hidden="true">
      <div className="upload-file" data-point="file">
        <PageIcon />
      </div>
      <div className="upload-lock" data-point="lock">
        <PadlockIcon />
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
