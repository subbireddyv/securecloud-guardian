import { useState, type SyntheticEvent } from "react";

import { useAdminData, type AdminPageProps } from "../adminData";
import type { AppSettings, Session } from "../api";
import { ChangeResult } from "../components/ChangeResult";
import { LoadProblem } from "../components/PageProblems";
import { fromGigabytes, toGigabytes } from "../format";

const load = (session: Session) => session.admin.readSettings();

interface SettingsFormProps {
  settings: AppSettings;
  busy: boolean;
  onSave: (settings: AppSettings) => void;
}

function SettingsForm({ settings, busy, onSave }: SettingsFormProps) {
  const [openSignUp, setOpenSignUp] = useState(settings.openSignUp);
  const [userLimit, setUserLimit] = useState(String(toGigabytes(settings.userLimitBytes)));
  const [totalLimit, setTotalLimit] = useState(String(toGigabytes(settings.totalLimitBytes)));

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onSave({
      openSignUp,
      userLimitBytes: fromGigabytes(Number(userLimit)),
      totalLimitBytes: fromGigabytes(Number(totalLimit)),
    });
  };

  const limitField = (id: string, label: string, note: string, value: string, set: (v: string) => void) => (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="number"
        min="0"
        max="1000000"
        step="0.001"
        required
        aria-describedby={`${id}-note`}
        value={value}
        onChange={(event) => {
          set(event.target.value);
        }}
      />
      <p id={`${id}-note`} className="quiet field-note">
        {note}
      </p>
    </div>
  );

  return (
    <form className="form" onSubmit={submit}>
      <fieldset>
        <legend>Who can create an account</legend>
        <label className="choice">
          <input
            type="radio"
            name="mode"
            checked={openSignUp}
            onChange={() => {
              setOpenSignUp(true);
            }}
          />
          <span>
            Open sign-up
            <small className="quiet">Anyone who can reach this website</small>
          </span>
        </label>
        <label className="choice">
          <input
            type="radio"
            name="mode"
            checked={!openSignUp}
            onChange={() => {
              setOpenSignUp(false);
            }}
          />
          <span>
            Invite only
            <small className="quiet">People with a code from the Invites page</small>
          </span>
        </label>
      </fieldset>
      {limitField(
        "user-limit",
        "Normal limit for each user, in GB",
        "You can give one user another limit on the Users page.",
        userLimit,
        setUserLimit,
      )}
      {limitField(
        "total-limit",
        "Limit for all files together, in GB",
        "The nodes need about 1.7 times this space, because of the spare pieces.",
        totalLimit,
        setTotalLimit,
      )}
      <button type="submit" className="button" disabled={busy}>
        Save the settings
      </button>
    </form>
  );
}

export function SettingsPage(props: AdminPageProps) {
  const { data, loadProblem, problem, done, busy, refresh, change } = useAdminData(props, load);
  return (
    <main id="main" className="page">
      <h1 tabIndex={-1}>Settings</h1>
      <LoadProblem text={loadProblem} onRetry={() => void refresh()} />
      {data && (
        <section className="panel text-panel" aria-label="Settings">
          <SettingsForm
            // Starts again with the saved values, also when somebody else changed them.
            key={JSON.stringify(data)}
            settings={data}
            busy={busy}
            onSave={(settings) =>
              void change(() => props.session.admin.changeSettings(settings), "The settings are saved.")
            }
          />
          <ChangeResult problem={problem} done={done} />
        </section>
      )}
    </main>
  );
}
