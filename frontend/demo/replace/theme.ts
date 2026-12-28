import { useLayoutEffect, useState } from "react";

export type Theme = "light" | "dark";

/** The real app stores this choice. The demo stores nothing. */
export function useTheme(): [Theme, () => void] {
  const [theme, setTheme] = useState<Theme>("dark");

  useLayoutEffect(() => {
    document.documentElement.dataset["theme"] = theme;
  }, [theme]);

  return [
    theme,
    () => {
      setTheme(theme === "dark" ? "light" : "dark");
    },
  ];
}
