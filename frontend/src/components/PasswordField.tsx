import { useId, useState, type ReactNode, type Ref } from "react";

interface PasswordFieldProps {
  label: string;
  value: string;
  autoComplete: "current-password" | "new-password";
  inputRef?: Ref<HTMLInputElement>;
  describedBy?: string;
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
  onChange,
  children,
}: PasswordFieldProps) {
  const [shown, setShown] = useState(false);
  const id = useId();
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
          aria-describedby={describedBy}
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
      {children}
    </div>
  );
}
