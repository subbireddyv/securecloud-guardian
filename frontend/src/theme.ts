import { useEffect, useState } from "react";

export type Theme = "light" | "dark";

const KEY = "theme";
const DARK = "(prefers-color-scheme: dark)";

function storedTheme(): Theme | undefined {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Follows the system until the person chooses. Only that choice is stored. */
export function useTheme(): [Theme, () => void] {
  const [chosen, setChosen] = useState(storedTheme);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia(DARK).matches);

  useEffect(() => {
    const query = window.matchMedia(DARK);
    const update = () => {
      setSystemDark(query.matches);
    };
    query.addEventListener("change", update);
    return () => {
      query.removeEventListener("change", update);
    };
  }, []);

  const theme = chosen ?? (systemDark ? "dark" : "light");
  useEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);

  return [
    theme,
    () => {
      const next = theme === "dark" ? "light" : "dark";
      setChosen(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // The choice then lasts until the page is closed.
      }
    },
  ];
}
