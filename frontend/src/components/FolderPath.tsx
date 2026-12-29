import { FileName } from "./FileName";
import { BackIcon } from "./icons";

interface FolderPathProps {
  path: string[];
  onOpen: (path: string[]) => void;
}

/** Where the person is, with a way to each folder above. */
export function FolderPath({ path, onOpen }: FolderPathProps) {
  if (!path.length) return null;
  return (
    <nav className="folder-path" aria-label="Open folder">
      <button
        type="button"
        className="button is-plain is-small"
        onClick={() => {
          onOpen(path.slice(0, -1));
        }}
      >
        <BackIcon /> Back
      </button>
      <ol>
        {["My files", ...path].map((name, depth) => (
          <li key={depth}>
            {depth === path.length ? (
              <strong aria-current="page">
                <FileName name={name} />
              </strong>
            ) : (
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  onOpen(path.slice(0, depth));
                }}
              >
                <FileName name={name} />
              </button>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
