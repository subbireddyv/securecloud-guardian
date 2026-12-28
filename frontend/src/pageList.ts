import type { Role } from "./api";
import {
  FolderIcon,
  InviteIcon,
  LogIcon,
  OverviewIcon,
  PeopleIcon,
  PersonIcon,
  PulseIcon,
  ServerIcon,
  SettingsIcon,
} from "./components/icons";

export interface Page {
  path: string;
  title: string;
  Icon: typeof FolderIcon;
}

const NODES = { path: "/nodes", title: "Storage nodes", Icon: ServerIcon };
const ACCOUNT = { path: "/account", title: "Account", Icon: PersonIcon };

/** The menu of each role. The first page opens after the login. The server checks roles too. */
export const PAGES: Record<Role, [Page, ...Page[]]> = {
  user: [
    { path: "/files", title: "My files", Icon: FolderIcon },
    { path: "/shared", title: "Shared with me", Icon: PeopleIcon },
    NODES,
    ACCOUNT,
  ],
  admin: [
    { path: "/admin", title: "Overview", Icon: OverviewIcon },
    { path: "/admin/users", title: "Users", Icon: PeopleIcon },
    { path: "/admin/invites", title: "Invites", Icon: InviteIcon },
    NODES,
    { path: "/admin/warnings", title: "Activity warnings", Icon: PulseIcon },
    { path: "/admin/audit", title: "Audit log", Icon: LogIcon },
    { path: "/admin/settings", title: "Settings", Icon: SettingsIcon },
    ACCOUNT,
  ],
};
