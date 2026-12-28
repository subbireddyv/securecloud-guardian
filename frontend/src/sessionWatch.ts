import { useEffect } from "react";

import type { Session } from "./api";
import { ApiError } from "./api";

const CHECK_MS = 30_000;
const CHANNEL = "session";

const ENDED = "Your login has ended. Log in again to continue.";
const REPLACED = "Somebody else logged in with this browser, so this login was closed.";

/** Tells the other tabs that a login or logout happened. It carries no names or keys. */
export function announceSessionChange(): void {
  const channel = new BroadcastChannel(CHANNEL);
  channel.postMessage("changed");
  channel.close();
}

/** Ends the session here soon after it has ended on the server, even if nobody clicks. */
export function useSessionWatch(
  session: Session | undefined,
  onEnded: (message: string) => void,
): void {
  useEffect(() => {
    if (!session) return;
    const check = () => {
      if (Date.now() >= session.endsAt) {
        onEnded(ENDED);
        return;
      }
      session.account().then(
        ({ userId }) => {
          // All tabs share one login cookie, so another tab can log in as somebody else.
          if (userId !== session.userId) onEnded(REPLACED);
        },
        (error: unknown) => {
          if (error instanceof ApiError && error.code === "login_required") onEnded(ENDED);
        },
      );
    };
    const timer = setInterval(check, CHECK_MS);
    const channel = new BroadcastChannel(CHANNEL);
    channel.addEventListener("message", check);
    // Timers stop while the computer sleeps.
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      channel.close();
      document.removeEventListener("visibilitychange", check);
    };
  }, [session, onEnded]);
}
