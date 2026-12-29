import type { AreaProps } from "./UserArea";
import { AccountPage } from "./pages/AccountPage";
import { AuditPage } from "./pages/AuditPage";
import { InvitesPage } from "./pages/InvitesPage";
import { NodesPage } from "./pages/NodesPage";
import { OverviewPage } from "./pages/OverviewPage";
import { SettingsPage } from "./pages/SettingsPage";
import { UsersPage } from "./pages/UsersPage";
import { WarningsPage } from "./pages/WarningsPage";

/** The pages of an admin. An admin has no file pages, and the server refuses file requests. */
export function AdminArea({ session, path, health, checkedAt, onDeleted, onError }: AreaProps) {
  const props = { session, onError };
  if (path === "/admin") return <OverviewPage {...props} health={health} />;
  if (path === "/admin/users") return <UsersPage {...props} />;
  if (path === "/admin/invites") return <InvitesPage {...props} />;
  if (path === "/admin/warnings") return <WarningsPage {...props} />;
  if (path === "/admin/audit") return <AuditPage {...props} />;
  if (path === "/admin/settings") return <SettingsPage {...props} />;
  if (path === "/nodes") return <NodesPage health={health} checkedAt={checkedAt} />;
  if (path === "/account") return <AccountPage {...props} onDeleted={onDeleted} />;
  return null;
}
