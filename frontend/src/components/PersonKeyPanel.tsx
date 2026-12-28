import { useEffect, useState } from "react";

import { fingerprintOf, keyState, type KeyState, type KnownList, type PersonKey, type Session } from "../api";
import { Fingerprint } from "./Fingerprint";
import { CheckIcon, WarningIcon } from "./icons";
import { Problem } from "./Problem";

const STATES: Record<KeyState, [string, typeof CheckIcon]> = {
  "not-checked": ["Not checked", WarningIcon],
  checked: ["Checked", CheckIcon],
  changed: ["Key changed", WarningIcon],
};

export function KeyBadge({ state }: { state: KeyState }) {
  const [text, Icon] = STATES[state];
  return (
    <span className={`badge is-${state}`}>
      <Icon /> {text}
    </span>
  );
}

function useFingerprint(person: PersonKey | undefined): string | undefined {
  const [result, setResult] = useState<{ of: PersonKey; value: string }>();
  useEffect(() => {
    if (!person) return;
    let current = true;
    void fingerprintOf(person).then((value) => {
      if (current) setResult({ of: person, value });
    });
    return () => {
      current = false;
    };
  }, [person]);
  return result?.of === person ? result?.value : undefined;
}

interface PersonKeyPanelProps {
  session: Session;
  person: PersonKey;
  known: KnownList;
  onKnown: (list: KnownList) => void;
  onError: (error: unknown) => string;
}

/** Shows somebody's key, and lets the user say that they compared it with that person. */
export function PersonKeyPanel({ session, person, known, onKnown, onError }: PersonKeyPanelProps) {
  const [problem, setProblem] = useState<string>();
  const state = keyState(known, person);
  const old = state === "changed" ? known.get(person.username) : undefined;
  const value = useFingerprint(person);
  const oldValue = useFingerprint(old);

  const confirm = async () => {
    setProblem(undefined);
    try {
      onKnown(await session.knownKeys.remember(person, { confirmed: true, replaces: old?.publicKey }));
    } catch (error) {
      // The list may be newer now, for example from another tab. Show that one.
      setProblem(onError(error));
      session.knownKeys.load().then(onKnown, () => undefined);
    }
  };

  return (
    <section className="person-key" aria-label={`Key of ${person.username}`}>
      <p className="person-title">
        <strong>{person.username}</strong> <KeyBadge state={state} />
      </p>
      {old && (
        <div className="warning">
          <WarningIcon />
          <p>
            <strong>The key of {person.username} has changed.</strong> Sharing is stopped. Somebody
            may be trying to read your files. Ask {person.username} for the new fingerprint, by phone
            or in person.
          </p>
        </div>
      )}
      {oldValue && (
        <>
          <p className="quiet">The key that you knew:</p>
          <Fingerprint value={oldValue} />
          <p className="quiet">The new key:</p>
        </>
      )}
      {value && <Fingerprint value={value} />}
      {state === "checked" ? (
        <p className="quiet">You compared this fingerprint with {person.username}.</p>
      ) : (
        <>
          <p className="quiet">
            Compare it with {person.username} by phone or in person. They find their own fingerprint
            on their Account page.
          </p>
          <button type="button" className="button is-plain" onClick={() => void confirm()}>
            {old ? "The new fingerprint matches" : "The fingerprint matches"}
          </button>
        </>
      )}
      <Problem text={problem} />
    </section>
  );
}
