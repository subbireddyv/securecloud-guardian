import { useCallback, useEffect, useRef, useState } from "react";

import type { Session } from "./api";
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
  const [theme, changeTheme] = useTheme();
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
      <Header
        path={onFiles ? path : "/"}
        username={session?.username}
        theme={theme}
        onThemeChange={changeTheme}
      />
      {!onFiles && <HomePage health={health} checkedAt={checkedAt} />}
      {onFiles && !session && <LoginPage notice={notice} onLogin={setSession} />}
      {session && (
        // It stays in the page while hidden, so an upload goes on while you look around.
        <FilesPage
          key={session.userId}
          hidden={!onFiles}
          session={session}
          health={health}
          onSessionEnded={endSession}
        />
      )}
    </>
  );
}
