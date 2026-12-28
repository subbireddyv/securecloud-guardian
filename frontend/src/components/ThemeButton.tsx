import type { Theme } from "../theme";
import { MoonIcon, SunIcon } from "./icons";

export interface ThemeProps {
  theme: Theme;
  onThemeChange: () => void;
}

export function ThemeButton({ theme, onThemeChange }: ThemeProps) {
  return (
    <button type="button" className="icon-button" onClick={onThemeChange}>
      {theme === "dark" ? <SunIcon /> : <MoonIcon />}
      <span className="visually-hidden">{theme === "dark" ? "Use light mode" : "Use dark mode"}</span>
    </button>
  );
}
