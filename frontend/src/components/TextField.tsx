import { useId, type ComponentProps, type ReactNode } from "react";

import { FieldProblem } from "./FieldProblem";

interface TextFieldProps extends Omit<ComponentProps<"input">, "onChange" | "value" | "id"> {
  label: string;
  value: string;
  note?: ReactNode;
  problem?: string | undefined;
  onChange: (value: string) => void;
}

/** A field with an optional note, and with what is wrong with it. */
export function TextField({ label, note, problem, onChange, ...input }: TextFieldProps) {
  const id = useId();
  const [noteId, problemId] = [`${id}-note`, `${id}-problem`];
  const describedBy = [problem && problemId, note && noteId].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        required
        {...input}
        id={id}
        aria-describedby={describedBy || undefined}
        aria-invalid={problem ? true : undefined}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      <FieldProblem id={problemId} text={problem} />
      {note && (
        <p id={noteId} className="quiet field-note">
          {note}
        </p>
      )}
    </div>
  );
}
