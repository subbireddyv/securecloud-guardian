import { useState } from "react";

import { CheckIcon } from "./icons";

export function CopyButton({ text, label }: { text: string; label: string }) {
  const [result, setResult] = useState<"copied" | "failed">();
  return (
    <>
      <button
        type="button"
        className="button is-soft"
        onClick={() => {
          navigator.clipboard.writeText(text).then(
            () => {
              setResult("copied");
            },
            () => {
              setResult("failed");
            },
          );
        }}
      >
        {result === "copied" && <CheckIcon />} {label}
      </button>
      <span role="status" className={result === "failed" ? "quiet" : "visually-hidden"}>
        {result === "copied" && "Copied"}
        {result === "failed" && "The browser did not allow it. Select the text and copy it."}
      </span>
    </>
  );
}
