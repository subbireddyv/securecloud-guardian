import { useSyncExternalStore } from "react";

/** The folder of the demo on the website, without the slash at the end. */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

/** These pages ask for passwords, so the demo shows its sample accounts instead. */
const LEFT_OUT = ["/signup", "/recover"];

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
  };
}

function currentPath(): string {
  const path = window.location.pathname.slice(BASE.length) || "/";
  return LEFT_OUT.includes(path) ? "/login" : path;
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, currentPath);
}

export function replacePath(path: string): void {
  window.history.replaceState(null, "", BASE + path);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

export function goTo(path: string): void {
  window.history.pushState(null, "", BASE + path);
  window.dispatchEvent(new PopStateEvent("popstate"));
  window.scrollTo(0, 0);
}
