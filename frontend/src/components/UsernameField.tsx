import type { ReactNode } from "react";

interface UsernameFieldProps {
  value: string;
  onChange: (value: string) => void;
  describedBy?: string;
  children?: ReactNode;
}

export function UsernameField({ value, onChange, describedBy, children }: UsernameFieldProps) {
  return (
    <div className="field">
      <label htmlFor="username">Username</label>
      <input
        id="username"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck="false"
        required
        aria-describedby={describedBy}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {children}
    </div>
  );
}
