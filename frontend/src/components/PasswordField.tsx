import { useId, useState, type ReactNode, type Ref } from "react";

import { FieldProblem } from "./FieldProblem";

interface PasswordFieldProps {
  label: string;
  value: string;
  autoComplete: "current-password" | "new-password";
  inputRef?: Ref<HTMLInputElement>;
  describedBy?: string;
  problem?: string | undefined;
  onChange: (value: string) => void;
  children?: ReactNode;
}

/** A password with a button that shows or hides it. */
export function PasswordField({
  label,
  value,
  autoComplete,
  inputRef,
  describedBy,
  problem,
  onChange,
  children,
}: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  const id = useId();
  const problemId = `${id}-problem`;
  const descriptions = [problem && problemId, describedBy].filter(Boolean).join(" ");
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="password-field">
        <input
          ref={inputRef}
          id={id}
          type={shown ? "text" : "password"}
          autoComplete={autoComplete}
          autoCapitalize="none"
          spellCheck="false"
          required
          aria-describedby={descriptions || undefined}
          aria-invalid={problem ? true : undefined}
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
        <button
          type="button"
          onClick={() => {
            setShown(!shown);
          }}
        >
          {shown ? "Hide" : "Show"}
          <span className="visually-hidden"> {label.toLowerCase()}</span>
        </button>
      </div>
      <FieldProblem id={problemId} text={problem} />
      {children}
    </div>
  );
}
