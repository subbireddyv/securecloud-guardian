import { useId } from "react";

import type { PieceState } from "../nodes";

/** A page of 100 by 130, cut into five strips. Strip 1 always belongs to node 1, and so on. */
export const STRIPS = [
  "0,0 24,0 16,130 0,130",
  "24,0 38,0 44,130 16,130",
  "38,0 62,0 56,130 44,130",
  "62,0 78,0 82,130 56,130",
  "78,0 80,0 100,20 100,130 82,130",
];
export const PAGE = "0,0 80,0 100,20 100,130 0,130";

const TEXT_LINES = [
  [14, 30, 52],
  [14, 48, 72],
  [14, 66, 64],
  [14, 84, 72],
  [14, 102, 38],
] as const;

// What text looks like after encryption: blocks without meaning.
const SCRAMBLED = [
  [10, 14, 20], [36, 14, 10], [52, 14, 16], [10, 30, 9], [25, 30, 26], [57, 30, 9], [72, 30, 18],
  [10, 46, 12], [80, 46, 10], [8, 62, 10], [82, 62, 9], [10, 78, 8], [81, 78, 10],
  [10, 110, 24], [40, 110, 9], [55, 110, 19], [80, 110, 11],
] as const;

export function OpenPage() {
  return (
    <>
      <polygon className="page-open" points={PAGE} />
      <polygon className="page-fold" points="80,0 100,20 80,20" />
      {TEXT_LINES.map(([x, y, width]) => (
        <rect key={y} className="page-line" x={x} y={y} width={width} height="7" />
      ))}
    </>
  );
}

export function LockedPage() {
  return (
    <>
      <polygon className="page-locked" points={PAGE} />
      <polygon className="page-fold" points="80,0 100,20 80,20" />
      {SCRAMBLED.map(([x, y, width]) => (
        <rect key={`${String(x)}-${String(y)}`} className="page-block" x={x} y={y} width={width} height="7" />
      ))}
      <Padlock />
    </>
  );
}

function Padlock() {
  return (
    <g className="padlock">
      <path className="padlock-shackle" d="M37 64V51a13 13 0 0 1 26 0v13" />
      <rect className="padlock-body" x="27" y="62" width="46" height="37" rx="4" />
      <circle className="padlock-hole" cx="50" cy="77" r="4.5" />
      <rect className="padlock-hole" x="48" y="78" width="4" height="11" />
    </g>
  );
}

function Hatch({ id }: { id: string }) {
  return (
    <pattern id={id} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect className="hatch-line" width="2.5" height="8" />
    </pattern>
  );
}

interface SplitFileProps {
  pieces: PieceState[];
  /** Moves the strips apart. */
  spread?: boolean;
  className?: string;
}

/** The file as five strips. It is only a picture, so the same facts must also be in the text. */
export function SplitFile({ pieces, spread = false, className = "" }: SplitFileProps) {
  const id = useId();
  // Real pieces come last, so a dashed outline never covers their edge.
  const isReady = (strip: number) => Number(pieces[strip] === "ready");
  const drawingOrder = [0, 1, 2, 3, 4].sort((a, b) => isReady(a) - isReady(b));
  return (
    <svg
      className={`split-file ${spread ? "is-spread" : ""} ${className}`}
      viewBox="-26 -8 152 146"
      aria-hidden="true"
    >
      <defs>
        <Hatch id={`${id}-hatch`} />
        {STRIPS.map((points, strip) => (
          <clipPath key={points} id={`${id}-${String(strip)}`}>
            <polygon points={points} />
          </clipPath>
        ))}
      </defs>
      {drawingOrder.map((strip) => {
        const points = STRIPS[strip];
        const state = pieces[strip] ?? "missing";
        return (
          <g key={points} className={`strip strip-${String(strip + 1)} is-${state}`}>
            {state === "ready" && (
              <g clipPath={`url(#${id}-${String(strip)})`}>
                <LockedPage />
              </g>
            )}
            {state === "down" && <polygon points={points} fill={`url(#${id}-hatch)`} />}
            <polygon className="strip-edge" points={points} />
          </g>
        );
      })}
    </svg>
  );
}

/** One node: the outline of the page with only its own strip. */
export function NodePiece({ node, up }: { node: number; up: boolean | undefined }) {
  const id = useId();
  const points = STRIPS[node] ?? "";
  return (
    <svg className="node-piece" viewBox="-4 -4 108 138" aria-hidden="true">
      <defs>
        <Hatch id={`${id}-hatch`} />
        <clipPath id={`${id}-clip`}>
          <polygon points={points} />
        </clipPath>
      </defs>
      <polygon className="node-outline" points={PAGE} />
      {up === true && (
        <g clipPath={`url(#${id}-clip)`}>
          <LockedPage />
        </g>
      )}
      {up === false && <polygon points={points} fill={`url(#${id}-hatch)`} />}
      <polygon className={`strip-edge ${up ? "" : "is-dashed"}`} points={points} />
    </svg>
  );
}
