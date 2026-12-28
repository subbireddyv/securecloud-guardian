import { useId } from "react";

import { LockedPage, OpenPage, PAGE, STRIPS } from "./SplitFile";

const NODE_WIDTH = 92;
const nodeX = (node: number) => 18 + node * 108;
// Where the middle of each strip's lower edge is after the strips have moved apart.
const STRIP_X = [120, 202, 280, 356, 438];

/**
 * The main picture: the page is locked, comes apart, and each node gets one piece.
 * The order and timing are in story.css. Without motion it shows the last moment.
 */
export function StoryPicture() {
  const id = useId();
  return (
    <svg
      className="story"
      viewBox="0 0 560 580"
      role="img"
      aria-label="A page is locked, comes apart into five pieces, and each piece goes to its own storage node."
    >
      <defs>
        {STRIPS.map((points, strip) => (
          <clipPath key={points} id={`${id}-${String(strip)}`}>
            <polygon points={points} />
          </clipPath>
        ))}
      </defs>

      {STRIPS.map((points, node) => {
        const from = STRIP_X[node] ?? 0;
        const to = nodeX(node) + NODE_WIDTH / 2;
        return (
          <path
            key={points}
            className="story-path"
            d={`M${String(from)} 318C${String(from)} 380 ${String(to)} 366 ${String(to)} 432`}
          />
        );
      })}

      {STRIPS.map((points, node) => (
        <g key={points} transform={`translate(${String(nodeX(node))} 432)`}>
          <rect className="story-node" width={NODE_WIDTH} height="132" rx="8" />
          <rect className="story-slot" x="20" y="9" width="52" height="5" rx="2.5" />
          <g transform="translate(23.5 26) scale(.45)">
            <polygon className="story-outline" points={PAGE} />
          </g>
          <text className="story-label" x={NODE_WIDTH / 2} y="116">
            Node {node + 1}
          </text>
        </g>
      ))}

      {STRIPS.map((points, node) => (
        <g key={points} className={`story-courier courier-${String(node + 1)}`}>
          <g clipPath={`url(#${id}-${String(node)})`}>
            <LockedPage />
          </g>
          <polygon className="strip-edge" points={points} />
        </g>
      ))}

      <g transform="translate(180 32) scale(2)">
        {STRIPS.map((points, strip) => (
          <g key={points} className={`strip strip-${String(strip + 1)}`}>
            <g clipPath={`url(#${id}-${String(strip)})`}>
              <LockedPage />
            </g>
            <polygon className="strip-edge" points={points} />
          </g>
        ))}
        <g className="story-open">
          <OpenPage />
        </g>
      </g>
    </svg>
  );
}
