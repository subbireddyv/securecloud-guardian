import { useEffect, useRef, useState, type SyntheticEvent } from "react";

import type { NewRecoveryCode } from "../api";
import { useLeaveWarning } from "../leaving";
import { describeError } from "../messages";
import { saveToDisk } from "../saveToDisk";
import { CopyButton } from "./CopyButton";
import { WarningIcon } from "./icons";
import { Problem } from "./Problem";

function fileText(username: string, code: string): string {
  return [
    "SecureCloud Guardian recovery code",
    "",
    `Username: ${username}`,
    `Recovery code: ${code}`,
    "",
    "It replaces a forgotten password. Anyone who has it can open your files.",
    "Nobody can restore it. If you lose it and your password, your files are lost.",
    "",
  ].join("\r\n");
}

interface RecoveryCodeStepsProps {
  username: string;
  recovery: NewRecoveryCode;
  finishLabel: string;
  onDone: () => void;
}

/** Shows the new code once, then asks for parts of it. Nothing is final before that. */
export function RecoveryCodeSteps({ username, recovery, finishLabel, onDone }: RecoveryCodeStepsProps) {
  const [checking, setChecking] = useState(false);
  const [typed, setTyped] = useState(recovery.askedGroups.map(() => ""));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const title = useRef<HTMLHeadingElement>(null);
  useLeaveWarning(true);

  useEffect(() => {
    title.current?.focus();
  }, [checking]);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      await recovery.confirm(typed);
      onDone();
    } catch (error) {
      setProblem(describeError(error));
      setBusy(false);
    }
  };

  if (!checking) {
    return (
      <>
        <h1 ref={title} tabIndex={-1}>
          Save your recovery code
        </h1>
        <p className="quiet">You need it if you forget your password. It is shown only this time.</p>
        <p className="recovery-code" data-testid="recovery-code">
          {recovery.code.split("-").map((group, position) => (
            <span key={position}>{group}</span>
          ))}
        </p>
        <div className="button-row">
          <CopyButton text={recovery.code} label="Copy" />
          <button
            type="button"
            className="button is-soft"
            onClick={() => {
              const text = new Blob([fileText(username, recovery.code)], { type: "text/plain" });
              saveToDisk(text, `recovery-code-${username}.txt`);
            }}
          >
            Download
          </button>
        </div>
        <div className="warning">
          <WarningIcon />
          <p>
            <strong>Nobody can restore this code.</strong> Not an admin, and not the person who runs
            the server. If you lose the code and your password, your files are lost forever. Anyone
            who finds the code can open your files.
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => {
            setChecking(true);
          }}
        >
          I saved the code
        </button>
      </>
    );
  }
  return (
    <>
      <h1 ref={title} tabIndex={-1}>
        Check your code
      </h1>
      <p className="quiet">Type these three groups from the code that you saved.</p>
      <form onSubmit={(event) => void submit(event)}>
        {recovery.askedGroups.map((position, index) => (
          <div className="field" key={position}>
            <label htmlFor={`group-${String(position)}`}>Group {position + 1}</label>
            <input
              id={`group-${String(position)}`}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck="false"
              required
              maxLength={8}
              value={typed[index] ?? ""}
              onChange={(event) => {
                setTyped(typed.map((group, i) => (i === index ? event.target.value : group)));
              }}
            />
          </div>
        ))}
        <Problem text={problem} />
        <button type="submit" className="button" disabled={busy}>
          {busy ? "Checking..." : finishLabel}
        </button>
        <button
          type="button"
          className="button is-plain"
          onClick={() => {
            setProblem(undefined);
            setChecking(false);
          }}
        >
          Back to the code
        </button>
      </form>
    </>
  );
}
