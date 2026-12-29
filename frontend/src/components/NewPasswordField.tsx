import { useId, type Ref } from "react";

import { PASSWORD_RULES } from "../passwordRule";
import { CheckIcon } from "./icons";
import { PasswordField } from "./PasswordField";

interface NewPasswordFieldProps {
  label: string;
  value: string;
  username: string;
  inputRef?: Ref<HTMLInputElement>;
  problem?: string | undefined;
  onChange: (value: string) => void;
}

/** Every form that creates a password uses this. The rules are checked while typing. */
export function NewPasswordField({
  label,
  value,
  username,
  inputRef,
  problem,
  onChange,
}: NewPasswordFieldProps) {
  const rulesId = useId();
  const met = PASSWORD_RULES.filter(({ isMet }) => isMet(value, username));
  return (
    <PasswordField
      label={label}
      value={value}
      autoComplete="new-password"
      {...(inputRef && { inputRef })}
      problem={problem}
      describedBy={rulesId}
      onChange={onChange}
    >
      <ul id={rulesId} className="rules" aria-label="Rules for the password">
        {PASSWORD_RULES.map((rule) => {
          const isMet = met.includes(rule);
          return (
            <li key={rule.id} className={isMet ? "is-met" : ""}>
              <span className="rule-mark">{isMet && <CheckIcon />}</span>
              {rule.text}
              <span className="visually-hidden">{isMet ? ": done" : ": not yet"}</span>
            </li>
          );
        })}
      </ul>
      <p role="status" className="visually-hidden">
        {value && `${String(met.length)} of ${String(PASSWORD_RULES.length)} password rules are done`}
      </p>
    </PasswordField>
  );
}

export const RULES_PROBLEM = "The password does not meet every rule in the list yet.";
