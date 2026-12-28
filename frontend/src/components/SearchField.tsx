interface SearchFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
}

/** The search stays in this browser. The text is never sent. */
export function SearchField({ label, value, onChange }: SearchFieldProps) {
  return (
    <label>
      <span className="visually-hidden">{label}</span>
      <input
        type="search"
        className="search"
        placeholder={label}
        autoComplete="off"
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
    </label>
  );
}
