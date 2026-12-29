import type { Session } from "./api";
import { useFiles } from "./files";
import { nodesUp, type HealthState } from "./nodes";
import { AccountPage } from "./pages/AccountPage";
import { FilesPage } from "./pages/FilesPage";
import { NodesPage } from "./pages/NodesPage";
import { SharedPage } from "./pages/SharedPage";
import { useUploads } from "./uploads";

export interface AreaProps {
  session: Session;
  /** Undefined while the home page is shown. */
  path: string | undefined;
  health: HealthState;
  checkedAt: Date | undefined;
  onDeleted: () => void;
  /** Returns the message for the person, and ends the session if the server has ended it. */
  onError: (error: unknown) => string;
}

/** The pages of a user. Uploads and downloads belong to this part, so they go on between pages. */
export function UserArea({ session, path, health, checkedAt, onDeleted, onError }: AreaProps) {
  // A node that comes or goes is a good moment to ask again which pieces are stored.
  const state = useFiles(session, onError, nodesUp(health)?.join());
  const uploads = useUploads(session, () => void state.refresh(), onError);

  if (path === "/files") {
    return (
      <FilesPage session={session} state={state} uploads={uploads} health={health} onError={onError} />
    );
  }
  if (path === "/shared") {
    return <SharedPage session={session} state={state} health={health} onError={onError} />;
  }
  if (path === "/nodes") return <NodesPage health={health} checkedAt={checkedAt} />;
  if (path === "/account") {
    return (
      <AccountPage
        session={session}
        onDeleted={onDeleted}
        onChanged={() => void state.refresh()}
        onError={onError}
      />
    );
  }
  return null;
}
