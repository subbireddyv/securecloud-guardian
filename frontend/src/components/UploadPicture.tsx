import { useId } from "react";

import type { UploadProgress } from "../api";
import { NODES } from "../nodes";
import { LockedPage, OpenPage, PAGE, STRIPS } from "./SplitFile";

/**
 * Every part of this picture is a real count: how much of the page is locked, whether the
 * server has split a part, and how many pieces each node has confirmed.
 */
export function UploadPicture({ progress }: { progress: UploadProgress | undefined }) {
  const id = useId();
  const share = (count: number) => (progress ? (130 * count) / progress.chunks : 0);
  return (
    <svg className="upload-picture" viewBox="0 0 300 300" aria-hidden="true">
      <defs>
        {STRIPS.map((points, strip) => (
          <clipPath key={points} id={`${id}-${String(strip)}`}>
            <polygon points={points} />
          </clipPath>
        ))}
        <clipPath id={`${id}-locked`}>
          <rect className="grows" x="0" y="0" width="100" height={share(progress?.locked ?? 0)} />
        </clipPath>
        <clipPath id={`${id}-open`}>
          <rect
            className="grows"
            x="0"
            y={share(progress?.locked ?? 0)}
            width="100"
            height={130 - share(progress?.locked ?? 0)}
          />
        </clipPath>
      </defs>
      <g transform="translate(92 8) scale(1.16)" className={progress?.stored ? "is-spread" : ""}>
        {STRIPS.map((points, strip) => (
          <g key={points} className={`strip strip-${String(strip + 1)}`}>
            <g clipPath={`url(#${id}-${String(strip)})`}>
              <g clipPath={`url(#${id}-open)`}>
                <OpenPage />
              </g>
              <g clipPath={`url(#${id}-locked)`}>
                <LockedPage />
              </g>
            </g>
            <polygon className="strip-edge" points={points} />
          </g>
        ))}
      </g>
      {NODES.map((node, position) => {
        const height = share(progress?.piecesOn[node] ?? 0);
        return (
          <g key={node} transform={`translate(${String(8 + position * 60)} 208) scale(.44)`}>
            <polygon className="story-outline" points={PAGE} />
            <g clipPath={`url(#${id}-${String(position)})`}>
              <rect className="node-fill grows" y={130 - height} width="100" height={height} />
            </g>
            <polygon className="node-strip" points={STRIPS[position]} />
            <text className="upload-node" x="50" y="178">
              {position + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
