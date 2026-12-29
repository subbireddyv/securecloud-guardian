import { useLayoutEffect, useRef, useState, type ComponentProps } from "react";

export interface BeamLine {
  /** The "data-point" names of the two elements. */
  from: string;
  to: string;
  /** Moving: data is on its way. Broken: nothing can arrive. */
  state: "still" | "moving" | "broken";
  /** Something that travels along the line. Without it, there is only light. */
  parcel?: "page" | "piece";
}

type Boxes = Record<string, DOMRect>;

function curve(from: DOMRect, to: DOMRect): string {
  const path = (numbers: number[]) => {
    const [x1, y1, x2, y2, x3, y3, x4, y4] = numbers.map((number) => number.toFixed(1));
    return `M${x1} ${y1}C${x2} ${y2} ${x3} ${y3} ${x4} ${y4}`;
  };
  const centerX = (box: DOMRect) => box.x + box.width / 2;
  const centerY = (box: DOMRect) => box.y + box.height / 2;
  if (to.left < from.right) {
    const middle = (from.bottom + to.top) / 2;
    return path([centerX(from), from.bottom, centerX(from), middle, centerX(to), middle, centerX(to), to.top]);
  }
  const middle = (from.right + to.left) / 2;
  return path([from.right, centerY(from), middle, centerY(from), middle, centerY(to), to.left, centerY(to)]);
}

function Parcel({ kind, path }: { kind: "page" | "piece"; path: string }) {
  return (
    <g className={`parcel is-${kind}`} style={{ offsetPath: `path("${path}")` }}>
      {kind === "page" ? (
        <path className="parcel-page" d="M-11-14h15l7 7v21h-22z" />
      ) : (
        <rect className="parcel-piece" x="-7" y="-7" width="14" height="14" rx="4" />
      )}
    </g>
  );
}

interface BeamFieldProps extends ComponentProps<"div"> {
  lines: BeamLine[];
}

/** Draws beams of light between its children. It measures them, so any layout works. */
export function BeamField({ lines, className = "", children, ...props }: BeamFieldProps) {
  const field = useRef<HTMLDivElement>(null);
  const [boxes, setBoxes] = useState<Boxes>({});

  useLayoutEffect(() => {
    const element = field.current;
    if (!element) return;
    const points = [...element.querySelectorAll<HTMLElement>("[data-point]")];
    const measure = () => {
      const origin = element.getBoundingClientRect();
      setBoxes(
        Object.fromEntries(
          points.map((point) => {
            const { x, y, width, height } = point.getBoundingClientRect();
            return [point.dataset["point"] ?? "", new DOMRect(x - origin.x, y - origin.y, width, height)];
          }),
        ),
      );
    };
    const observer = new ResizeObserver(measure);
    for (const watched of [element, ...points]) observer.observe(watched);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <div ref={field} className={`beam-field ${className}`} {...props}>
      <svg className="beams" aria-hidden="true">
        {lines.map(({ from, to, state, parcel }) => {
          const [start, end] = [boxes[from], boxes[to]];
          if (!start || !end) return null;
          const path = curve(start, end);
          return (
            <g key={`${from}-${to}`} className={`beam-line is-${state}`}>
              <path className="beam-track" d={path} />
              {state === "moving" && <path className="beam" d={path} pathLength="100" />}
              {parcel && <Parcel kind={parcel} path={path} />}
            </g>
          );
        })}
      </svg>
      {children}
    </div>
  );
}
