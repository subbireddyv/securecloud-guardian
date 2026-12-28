const DIGITS_IN_ROW = 10;

/** Every hex digit is 4 bits, drawn as 2 by 2 squares. So the picture holds the whole value. */
function patternPath(fingerprint: string): string {
  return [...fingerprint]
    .flatMap((digit, position) => {
      const bits = parseInt(digit, 16);
      const x = (position % DIGITS_IN_ROW) * 2;
      const y = Math.floor(position / DIGITS_IN_ROW) * 2;
      return [0, 1, 2, 3]
        .filter((bit) => bits & (8 >> bit))
        .map((bit) => `M${String(x + (bit % 2))} ${String(y + (bit >> 1))}h1v1h-1z`);
    })
    .join("");
}

/** The same fingerprint twice: as text to read out, and as a pattern to compare by eye. */
export function Fingerprint({ value }: { value: string }) {
  return (
    <div className="fingerprint">
      <svg viewBox="-1 -1 22 10" aria-hidden="true" shapeRendering="crispEdges">
        <path d={patternPath(value)} />
      </svg>
      <code>
        {(value.match(/.{4}/g) ?? []).map((group, position) => (
          <span key={position}>{group} </span>
        ))}
      </code>
    </div>
  );
}
