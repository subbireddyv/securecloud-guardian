import { useCallback, useEffect, useRef, useState } from "react";

import { AdminArea } from "./AdminArea";
import type { Session } from "./api";
import { ApiError } from "./api";
import { AppLayout } from "./components/AppLayout";
import { Header } from "./components/Header";
import { useHealth } from "./health";
import { describeError, sessionEnded } from "./messages";
import { PAGES } from "./pageList";
import { HomePage } from "./pages/HomePage";
import { LoginPage, type Notice } from "./pages/LoginPage";
import { RecoverPage } from "./pages/RecoverPage";
import { SignUpPage } from "./pages/SignUpPage";
import { goTo, replacePath, usePath } from "./router";
import { announceSessionChange, useSessionWatch } from "./sessionWatch";
import { useTheme } from "./theme";
import { UserArea } from "./UserArea";

/** Tells screen readers about the new page, because the browser did not load one. */
function useNewPage(title: string): void {
  const previous = useRef(title);
  useEffect(() => {
    document.title = `${title} - SecureCloud Guardian`;
    if (previous.current === title) return;
    previous.current = title;
    document.querySelector<HTMLElement>("#main h1")?.focus();
  }, [title]);
}

const PUBLIC_TITLES: Record<string, string> = {
  "/signup": "Create an account",
  "/recover": "Recover your account",
};

export function App() {
  const path = usePath();
  const { health, checkedAt } = useHealth();
  const [theme, onThemeChange] = useTheme();
  const [session, setSession] = useState<Session>();
  const [notice, setNotice] = useState<Notice>();

  const pages = session && PAGES[session.role];
  const page = pages?.find((item) => item.path === path);
  const isHome =
    path === "/" || (!session && !["/login", "/signup", "/recover"].includes(path) && !isAppPath(path));
  // After the login, and for a page of the other role.
  const redirect = pages && !page && path !== "/" ? pages[0].path : undefined;

  useEffect(() => {
    if (redirect) replacePath(redirect);
  }, [redirect]);

  const endSession = useCallback(
    (text: string, isGood = false) => {
      session?.close();
      setSession(undefined);
      setNotice({ text, isGood });
    },
    [session],
  );
  useSessionWatch(session, endSession);

  const onError = useCallback(
    (error: unknown) => {
      const problem = describeError(error);
      if (sessionEnded(error)) endSession(problem);
      return problem;
    },
    [endSession],
  );

  const logOut = () => {
    if (!session) return;
    const told = session.logOut();
    endSession("You are logged out.", true);
    goTo("/login");
    told.then(announceSessionChange, (error: unknown) => {
      if (error instanceof ApiError && error.code === "login_required") return;
      // The keys are gone from this page, but only the server can end the session.
      setNotice({
        text: "You are logged out in this browser tab, but the server did not answer. Log in and out again later to end the session there too.",
        isGood: false,
      });
    });
  };

  const toLogin = (text: string) => {
    setNotice({ text, isGood: true });
    goTo("/login");
  };

  useNewPage(isHome ? "Home" : (page?.title ?? PUBLIC_TITLES[path] ?? "Log in"));

  const onDeleted = () => {
    endSession("Your account is deleted.", true);
    goTo("/login");
    announceSessionChange();
  };

  const area = { path: page?.path, health, checkedAt, onDeleted, onError };
  const themeProps = { theme, onThemeChange };
  const publicPage = () => {
    if (path === "/signup") {
      return (
        <SignUpPage
          onDone={() => {
            toLogin("Your account is ready. Log in to start.");
          }}
        />
      );
    }
    if (path === "/recover") {
      return (
        <RecoverPage
          onDone={() => {
            toLogin("Your new password is saved. Log in with it.");
          }}
        />
      );
    }
    return (
      <LoginPage
        key={notice?.text}
        notice={notice}
        onLogin={(started) => {
          setNotice(undefined);
          setSession(started);
          announceSessionChange();
        }}
      />
    );
  };
  return (
    <>
      <a className="skip-link" href="#main">
        Skip to the content
      </a>
      {(isHome || !session) && <Header onHome={isHome} loggedIn={session !== undefined} {...themeProps} />}
      {isHome && <HomePage health={health} checkedAt={checkedAt} />}
      {!isHome && !session && publicPage()}
      {session && pages && (
        // It stays in the page while hidden, so an upload goes on while you look around.
        <AppLayout
          hidden={isHome}
          username={session.username}
          role={session.role}
          pages={pages}
          path={path}
          onLogOut={logOut}
          {...themeProps}
        >
          {session.role === "admin" ? (
            <AdminArea session={session} {...area} />
          ) : (
            <UserArea session={session} {...area} />
          )}
        </AppLayout>
      )}
    </>
  );
}

/** A page that exists for some role, so it asks for a login. */
function isAppPath(path: string): boolean {
  return Object.values(PAGES).some((pages) => pages.some((page) => page.path === path));
}
