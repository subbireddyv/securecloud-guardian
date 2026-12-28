import { nameParts } from "../fileName";

/** Shows hidden characters as codes. They are not in the page, so they cannot move any text. */
export function FileName({ name }: { name: string }) {
  return (
    <bdi>
      {nameParts(name).map(({ text, hidden }, position) =>
        hidden ? (
          <span key={position} className="hidden-character" title="A hidden character in the name">
            {text}
          </span>
        ) : (
          text
        ),
      )}
    </bdi>
  );
}
