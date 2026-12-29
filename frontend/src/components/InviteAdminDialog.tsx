import { useRef, useState, type SyntheticEvent } from "react";

import type { AdminPageProps } from "../adminData";
import { ApiError, inviteAdmin, type NewInvite } from "../api";
import { Modal } from "./Modal";
import { PasswordField } from "./PasswordField";
import { Problem } from "./Problem";

interface InviteAdminDialogProps extends AdminPageProps {
  onCreated: (invite: NewInvite) => void;
  onClose: () => void;
}

export function InviteAdminDialog({ session, onError, onCreated, onClose }: InviteAdminDialogProps) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const passwordInput = useRef<HTMLInputElement>(null);

  const submit = async (event: SyntheticEvent) => {
    event.preventDefault();
    setBusy(true);
    setProblem(undefined);
    try {
      onCreated(await inviteAdmin(session, password));
    } catch (error) {
      const isWrong = error instanceof ApiError && error.code === "login_failed";
      setProblem(isWrong ? "The password is wrong." : onError(error));
      setBusy(false);
      if (isWrong) passwordInput.current?.select();
    }
  };

  return (
    <Modal title="Invite an admin?" onClose={onClose}>
      <form className="form" onSubmit={(event) => void submit(event)}>
        <p>
          The code creates one new admin account. It works once, within 24 hours. The code expires,
          the account does not. An admin can see the names, emails and phone numbers of all users, disable accounts and invite more admins.
          An admin cannot open files.
        </p>
        <PasswordField
          label="Your password"
          value={password}
          autoComplete="current-password"
          inputRef={passwordInput}
          onChange={setPassword}
        />
        <Problem text={problem} />
        <div className="dialog-actions">
          <button type="button" className="button is-plain" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="button" disabled={busy}>
            {busy ? "Checking your password..." : "Create the admin code"}
          </button>
        </div>
      </form>
    </Modal>
  );
}
