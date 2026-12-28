import type { Theme } from "../theme";
import { MoonIcon, SunIcon } from "./icons";
import { Link } from "./Link";
import { STRIPS } from "./SplitFile";

interface HeaderProps {
  path: string;
  username: string | undefined;
  theme: Theme;
  onThemeChange: () => void;
}

function Mark() {
  return (
    <svg className="mark" viewBox="-14 -2 128 134" aria-hidden="true">
      {STRIPS.map((points, strip) => (
        <polygon key={points} className={`mark-${String(strip + 1)}`} points={points} />
      ))}
    </svg>
  );
}

export function Header({ path, username, theme, onThemeChange }: HeaderProps) {
  const current = (href: string) => (path === href ? "page" : undefined);
  return (
    <header className="header">
      <Link className="brand" href="/" aria-current={current("/")}>
        <Mark />
        SecureCloud Guardian
      </Link>
      <nav aria-label="Main">
        <Link href="/files" aria-current={current("/files")}>
          {username ? "My files" : "Log in"}
        </Link>
        {username && <span className="who">{username}</span>}
        <button type="button" className="icon-button" onClick={onThemeChange}>
          {theme === "dark" ? <SunIcon /> : <MoonIcon />}
          <span className="visually-hidden">
            {theme === "dark" ? "Use light mode" : "Use dark mode"}
          </span>
        </button>
      </nav>
    </header>
  );
}
