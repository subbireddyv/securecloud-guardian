import { useCallback, useEffect, useRef, useState } from "react";

import type { Session } from "./api";
import { AppLayout } from "./components/AppLayout";
import { Header } from "./components/Header";
import { useHealth } from "./health";
import { FilesPage } from "./pages/FilesPage";
import { HomePage } from "./pages/HomePage";
import { LoginPage } from "./pages/LoginPage";
import { usePath } from "./router";
import { useTheme } from "./theme";

/** Tells screen readers about the new page, because the browser did not load one. */
function useNewPage(title: string): void {
  const previous = useRef(title);
  useEffect(() => {
    document.title = `${title} - SecureCloud Guardian`;
    if (previous.current === title) return;
    previous.current = title;
    document.querySelector<HTMLElement>("#main:not([hidden]) h1")?.focus();
  }, [title]);
}

export function App() {
  const path = usePath();
  const { health, checkedAt } = useHealth();
  const [theme, onThemeChange] = useTheme();
  const themeProps = { theme, onThemeChange };
  const [session, setSession] = useState<Session>();
  const [notice, setNotice] = useState<string>();
  const onFiles = path === "/files";
  const endSession = useCallback((message: string) => {
    setNotice(message);
    setSession(undefined);
  }, []);
  useNewPage(onFiles ? (session ? "My files" : "Log in") : "Home");

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to the content
      </a>
      {!(onFiles && session) && (
        <Header onHome={!onFiles} loggedIn={session !== undefined} {...themeProps} />
      )}
      {!onFiles && <HomePage health={health} checkedAt={checkedAt} />}
      {onFiles && !session && <LoginPage notice={notice} onLogin={setSession} />}
      {session && (
        // It stays in the page while hidden, so an upload goes on while you look around.
        <AppLayout key={session.userId} hidden={!onFiles} username={session.username} {...themeProps}>
          <FilesPage
            hidden={!onFiles}
            session={session}
            health={health}
            checkedAt={checkedAt}
            onSessionEnded={endSession}
          />
        </AppLayout>
      )}
    </>
  );
}
