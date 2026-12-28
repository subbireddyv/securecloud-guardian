import { WarningIcon } from "./icons";

/** The place for an error next to a form or button. Screen readers read it at once. */
export function Problem({ text }: { text: string | undefined }) {
  return (
    <div role="alert">
      {text && (
        <p className="problem">
          <WarningIcon /> {text}
        </p>
      )}
    </div>
  );
}
