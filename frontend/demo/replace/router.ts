import { useSyncExternalStore } from "react";

/** The folder of the demo on the website, without the slash at the end. */
export const BASE = import.meta.env.BASE_URL.replace(/\/$/, "");

function subscribe(onChange: () => void): () => void {
  window.addEventListener("popstate", onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
  };
}

const currentPath = () => window.location.pathname.slice(BASE.length) || "/";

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
