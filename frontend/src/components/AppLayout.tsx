import { useEffect, useRef, type ReactNode } from "react";

import type { Role } from "../api";
import type { Page } from "../pageList";
import { LogOutIcon, MenuIcon, PersonIcon } from "./icons";
import { Link } from "./Link";
import { Logo } from "./Logo";
import { ThemeButton, type ThemeProps } from "./ThemeButton";

interface MenuProps extends ThemeProps {
  username: string;
  role: Role;
  pages: Page[];
  path: string;
  onLogOut: () => void;
}

const ROLE_NAMES = { admin: "Admin", user: "User" };

const Avatar = ({ username }: { username: string }) => (
  <span className="avatar" aria-hidden="true">
    {username.slice(0, 1).toUpperCase()}
  </span>
);

function SidebarContent({ username, role, pages, path, onLogOut, theme, onThemeChange }: MenuProps) {
  return (
    <>
      <Link className="brand" href="/">
        <Logo /> SecureCloud Guardian
      </Link>
      <nav aria-label="Main">
        {pages.map(({ path: href, title, Icon }) => (
          <Link key={href} href={href} aria-current={href === path ? "page" : undefined}>
            <Icon /> {title}
          </Link>
        ))}
      </nav>
      <div className="sidebar-user">
        <Avatar username={username} />
        <span className="sidebar-name">
          {username}
          <small className="quiet">{ROLE_NAMES[role]}</small>
        </span>
        <ThemeButton theme={theme} onThemeChange={onThemeChange} />
        <button type="button" className="button is-plain log-out" onClick={onLogOut}>
          <LogOutIcon /> Log out
        </button>
      </div>
    </>
  );
}

function AccountMenu({ username, role, onLogOut }: Pick<MenuProps, "username" | "role" | "onLogOut">) {
  const menu = useRef<HTMLDivElement>(null);
  return (
    <>
      <button type="button" className="account-button" popoverTarget="account-menu">
        <Avatar username={username} />
        <span className="account-name">{username}</span>
        <span className="visually-hidden">Account menu</span>
      </button>
      <div
        ref={menu}
        id="account-menu"
        className="account-menu"
        popover="auto"
        onClick={(event) => {
          if ((event.target as Element).closest("a")) menu.current?.hidePopover();
        }}
      >
        <p>
          <strong>{username}</strong>
          <small className="quiet">{ROLE_NAMES[role]}</small>
        </p>
        <Link href="/account">
          <PersonIcon /> Account
        </Link>
        <button type="button" onClick={onLogOut}>
          <LogOutIcon /> Log out
        </button>
      </div>
    </>
  );
}

interface AppLayoutProps extends MenuProps {
  hidden: boolean;
  children: ReactNode;
}

/** A side menu next to the page. On a phone, a button opens the same menu. */
export function AppLayout({ hidden, children, ...menu }: AppLayoutProps) {
  const drawer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (hidden) drawer.current?.close();
  }, [hidden]);

  return (
    <div className="app-layout" hidden={hidden}>
      <aside className="sidebar">
        <SidebarContent {...menu} />
      </aside>
      <header className="top-bar">
        <button
          type="button"
          className="icon-button menu-button"
          onClick={() => drawer.current?.showModal()}
        >
          <MenuIcon />
          <span className="visually-hidden">Open the menu</span>
        </button>
        <Link className="brand" href="/">
          <Logo /> <span>SecureCloud Guardian</span>
        </Link>
        <AccountMenu {...menu} />
      </header>
      <dialog
        ref={drawer}
        className="drawer"
        aria-label="Menu"
        onClick={(event) => {
          const target = event.target as Element;
          // The dialog itself is the target of a click on the dark area next to it.
          if (target === event.currentTarget || target.closest("a")) event.currentTarget.close();
        }}
      >
        <div className="sidebar">
          <SidebarContent {...menu} />
          <button type="button" className="button is-plain" onClick={() => drawer.current?.close()}>
            Close the menu
          </button>
        </div>
      </dialog>
      {children}
    </div>
  );
}
