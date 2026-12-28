import { useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

const KEY = "theme";

function storedTheme(): Theme | undefined {
  try {
    const value = localStorage.getItem(KEY);
    return value === "light" || value === "dark" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Dark until the person chooses. Only that choice is stored. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState(() => storedTheme() ?? "dark");

  useLayoutEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);

  return [
    theme,
    () => {
      const next = theme === "dark" ? "light" : "dark";
      setTheme(next);
      try {
        localStorage.setItem(KEY, next);
      } catch {
        // The choice then lasts until the page is closed.
      }
    },
  ];
}
