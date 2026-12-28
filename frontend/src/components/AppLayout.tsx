import { useEffect, useRef, type ReactNode } from "react";

import { FolderIcon, MenuIcon, ServerIcon } from "./icons";
import { Link } from "./Link";
import { Logo } from "./Logo";
import { ThemeButton, type ThemeProps } from "./ThemeButton";

interface SidebarProps extends ThemeProps {
  username: string;
}

function SidebarContent({ username, theme, onThemeChange }: SidebarProps) {
  return (
    <>
      <Link className="brand" href="/">
        <Logo /> SecureCloud Guardian
      </Link>
      <nav aria-label="Main">
        <Link href="/files" aria-current="page">
          <FolderIcon /> My files
        </Link>
        <a href="#nodes">
          <ServerIcon /> Storage nodes
        </a>
      </nav>
      <div className="sidebar-user">
        <span className="avatar" aria-hidden="true">
          {username.slice(0, 1).toUpperCase()}
        </span>
        <span className="sidebar-name">{username}</span>
        <ThemeButton theme={theme} onThemeChange={onThemeChange} />
      </div>
    </>
  );
}

interface AppLayoutProps extends SidebarProps {
  hidden: boolean;
  children: ReactNode;
}

/** A side menu next to the page. On a phone, a button opens the same menu. */
export function AppLayout({ hidden, children, ...sidebar }: AppLayoutProps) {
  const drawer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (hidden) drawer.current?.close();
  }, [hidden]);

  return (
    <div className="app-layout" hidden={hidden}>
      <aside className="sidebar">
        <SidebarContent {...sidebar} />
      </aside>
      <header className="phone-bar">
        <Link className="brand" href="/">
          <Logo /> SecureCloud Guardian
        </Link>
        <button type="button" className="icon-button" onClick={() => drawer.current?.showModal()}>
          <MenuIcon />
          <span className="visually-hidden">Open the menu</span>
        </button>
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
          <SidebarContent {...sidebar} />
          <button type="button" className="button is-plain" onClick={() => drawer.current?.close()}>
            Close the menu
          </button>
        </div>
      </dialog>
      {children}
    </div>
  );
}
