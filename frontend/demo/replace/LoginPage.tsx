import { useState } from "react";

import type { Session } from "../../src/api";
import { AuthCard } from "../../src/components/AuthCard";
import { CheckIcon } from "../../src/components/icons";
import { Problem } from "../../src/components/Problem";
import type { Notice } from "../../src/pages/LoginPage";
import { accounts } from "../demo";

export type { Notice } from "../../src/pages/LoginPage";

const PEOPLE = [
  { username: "maya", title: "Maya, a user", text: "Upload a file, share it with tom, and open the recipe from tom." },
  { username: "tom", title: "Tom, a user", text: "See what maya shared, or share a file with maya." },
  {
    username: "admin",
    title: "Admin",
    text: "Manage users and limits, and review activity warnings. Admins cannot open files.",
  },
];

interface LoginPageProps {
  notice: Notice | undefined;
  onLogin: (session: Session) => void;
}

export function LoginPage({ notice, onLogin }: LoginPageProps) {
  const [problem, setProblem] = useState<string>();

  const open = (username: string) => {
    const session = accounts.open(username);
    if (session) onLogin(session);
    else setProblem("The admin has disabled this account. Open the admin account to enable it again.");
  };

  return (
    <AuthCard busy={false}>
      <h1 tabIndex={-1}>Open a sample account</h1>
      <p role="status" className="done">
        {notice?.isGood && (
          <>
            <CheckIcon /> {notice.text}
          </>
        )}
      </p>
      <p className="quiet">
        One click is enough. The real app asks for a password here, which never leaves the browser.
      </p>
      <Problem text={problem ?? (notice?.isGood === false ? notice.text : undefined)} />
      <ul className="demo-accounts">
        {PEOPLE.map(({ username, title, text }) => (
          <li key={username}>
            <button
              type="button"
              aria-describedby={`about-${username}`}
              onClick={() => {
                open(username);
              }}
            >
              <span className="avatar" aria-hidden="true">
                {title.slice(0, 1)}
              </span>
              <strong>{title}</strong>
              <small id={`about-${username}`} className="quiet">
                {text}
              </small>
            </button>
          </li>
        ))}
      </ul>
      <p className="quiet">All people, files and warnings in this demo are made up.</p>
    </AuthCard>
  );
}
