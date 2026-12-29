import { useEffect, useRef, useState, type ReactNode } from "react";

import type { NewRecoveryCode } from "../api";
import { useLeaveWarning } from "../leaving";
import { describeError } from "../messages";
import { saveToDisk } from "../saveToDisk";
import { CopyButton } from "./CopyButton";
import { Dialog } from "./Dialog";
import { WarningIcon } from "./icons";
import { Problem } from "./Problem";

export const SKIP_WARNING =
  "If you forget your password and have no recovery code, nobody can open your files again.";

function fileText(username: string, code: string): string {
  return [
    "SecureCloud Guardian recovery code",
    "",
    `User ID: ${username}`,
    `Recovery code: ${code}`,
    "",
    "It is only for a forgotten password. You do not need it to log in.",
    "Anyone who has it can open your files.",
    "Nobody can restore it. If you lose it and your password, your files are lost.",
    "",
  ].join("\r\n");
}

interface RecoveryCodeStepsProps {
  username: string;
  recovery: NewRecoveryCode;
  /** Left out in a window, which has its own title. */
  title?: string;
  /** What stays as it is until the new code is saved. */
  note?: string;
  onDone: () => void;
  /** Only for a new account. */
  onSkip?: () => Promise<void>;
  /** Takes the error, for example to go back to the form. Returns false to show it here. */
  onRefused?: (error: unknown) => boolean;
  /** More buttons, next to "I saved it". */
  children?: ReactNode;
}

/** Shows the new code once. Nothing is final before the person presses a button. */
export function RecoveryCodeSteps(props: RecoveryCodeStepsProps) {
  const { username, recovery, title, note, onDone, onSkip, onRefused, children } = props;
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string>();
  const start = useRef<HTMLHeadingElement & HTMLParagraphElement>(null);
  useLeaveWarning(true);

  useEffect(() => {
    start.current?.focus();
  }, []);

  const end = async (action: () => Promise<void>) => {
    setAsking(false);
    setBusy(true);
    setProblem(undefined);
    try {
      await action();
      onDone();
    } catch (error) {
      if (onRefused?.(error)) return;
      setProblem(describeError(error));
      setBusy(false);
    }
  };

  return (
    <>
      {title && (
        <h1 ref={start} tabIndex={-1}>
          {title}
        </h1>
      )}
      <p ref={title ? undefined : start} tabIndex={-1} className="quiet">
        It is <strong>only for a forgotten password</strong>. You do not need it to log in. It is
        shown only this time.
      </p>
      <p className="recovery-code" data-testid="recovery-code">
        {recovery.code.split("-").map((group, position) => (
          <span key={position}>{group}</span>
        ))}
      </p>
      <div className="button-row">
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
        <CopyButton text={recovery.code} label="Copy" />
      </div>
      <div className="warning">
        <WarningIcon />
        <p>
          <strong>Nobody can restore this code.</strong> Not an admin, and not the person who runs
          the server. Anyone who finds it can open your files.
        </p>
      </div>
      {note && <p className="quiet">{note}</p>}
      <Problem text={problem} />
      <div className="recovery-actions">
        <button type="button" className="button" disabled={busy} onClick={() => void end(recovery.finish)}>
          {busy ? "Saving..." : "I saved it"}
        </button>
        {onSkip && (
          <button
            type="button"
            className="button is-plain"
            disabled={busy}
            onClick={() => {
              setAsking(true);
            }}
          >
            Skip for now
          </button>
        )}
        {children}
      </div>
      {asking && onSkip && (
        <Dialog
          title="Continue without a recovery code?"
          confirmLabel="Continue without it"
          onCancel={() => {
            setAsking(false);
          }}
          onConfirm={() => void end(onSkip)}
        >
          <p>{SKIP_WARNING}</p>
        </Dialog>
      )}
    </>
  );
}
