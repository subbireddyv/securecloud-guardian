import { useState, type SyntheticEvent } from "react";

import type { UserSummary } from "../api";
import { fromGigabytes, toGigabytes } from "../format";
import { Modal } from "./Modal";

interface SpaceLimitDialogProps {
  user: UserSummary;
  onSave: (limitBytes: number | null) => void;
  onClose: () => void;
}

export function SpaceLimitDialog({ user, onSave, onClose }: SpaceLimitDialogProps) {
  const [own, setOwn] = useState(user.ownLimitBytes !== null);
  const [value, setValue] = useState(String(toGigabytes(user.ownLimitBytes ?? 2 * 1024 ** 3)));

  const submit = (event: SyntheticEvent) => {
    event.preventDefault();
    onSave(own ? fromGigabytes(Number(value)) : null);
  };

  return (
    <Modal title={`Space for ${user.username}`} onClose={onClose}>
      <form className="form" onSubmit={submit}>
        <fieldset>
          <legend className="visually-hidden">Which limit</legend>
          <label className="choice">
            <input
              type="radio"
              name="limit"
              checked={!own}
              onChange={() => {
                setOwn(false);
              }}
            />
            The normal limit from the settings
          </label>
          <label className="choice">
            <input
              type="radio"
              name="limit"
              checked={own}
              onChange={() => {
                setOwn(true);
              }}
            />
            A limit only for this user
          </label>
        </fieldset>
        {own && (
          <div className="field">
            <label htmlFor="own-limit">Limit in GB</label>
            <input
              id="own-limit"
              type="number"
              min="0"
              max="1000"
              step="0.001"
              required
              value={value}
              onChange={(event) => {
                setValue(event.target.value);
              }}
            />
          </div>
        )}
        <p className="quiet">
          A lower limit deletes nothing. It only stops new uploads until there is space again.
        </p>
        <div className="dialog-actions">
          <button type="button" className="button is-plain" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button">
            Save the limit
          </button>
        </div>
      </form>
    </Modal>
  );
}
