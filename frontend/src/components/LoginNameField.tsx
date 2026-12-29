import { TextField } from "./TextField";

interface LoginNameFieldProps {
  value: string;
  onChange: (value: string) => void;
}

/** The server finds the account by any of the three. */
export function LoginNameField(props: LoginNameFieldProps) {
  return (
    <TextField
      {...props}
      label="User ID, email or phone number"
      autoComplete="username"
      autoCapitalize="none"
      spellCheck="false"
      maxLength={254}
      note="A phone number starts with + and the country code."
    />
  );
}
