import { Link } from "./Link";
import { Logo } from "./Logo";
import { ThemeButton, type ThemeProps } from "./ThemeButton";

interface HeaderProps extends ThemeProps {
  onHome: boolean;
  loggedIn: boolean;
}

/** The header of the home and login pages. */
export function Header({ onHome, loggedIn, theme, onThemeChange }: HeaderProps) {
  return (
    <header className="header">
      <div className="sky" aria-hidden="true">
        <div className="aurora" />
      </div>
      <Link className="brand" href="/" aria-current={onHome ? "page" : undefined}>
        <Logo /> SecureCloud Guardian
      </Link>
      <nav aria-label="Main">
        {onHome && (
          <>
            <a href="#features">Features</a>
            <a href="#how">How it works</a>
            <a href="#limits">Limits</a>
          </>
        )}
        <ThemeButton theme={theme} onThemeChange={onThemeChange} />
        {onHome && (
          <Link className="button is-contrast" href="/login">
            {loggedIn ? "Open the app" : "Log in"}
          </Link>
        )}
      </nav>
    </header>
  );
}
