import { WarningIcon } from "./icons";

/** What is wrong with one field. The form also says that some fields need a change. */
export function FieldProblem({ id, text }: { id: string; text: string | undefined }) {
  if (!text) return null;
  return (
    <p id={id} className="field-problem">
      <WarningIcon /> {text}
    </p>
  );
}

export const MARKED_FIELDS = "Some fields need a change. They are marked above.";
