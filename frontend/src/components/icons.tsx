import type { ReactNode } from "react";

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

export const CheckIcon = () => (
  <Icon>
    <path d="M4 12.5 9.5 18 20 6.5" />
  </Icon>
);

export const CrossIcon = () => (
  <Icon>
    <path d="M6 6l12 12M18 6 6 18" />
  </Icon>
);

export const WarningIcon = () => (
  <Icon>
    <path d="M12 3 22 20H2zM12 10v4M12 17v.5" />
  </Icon>
);

export const SunIcon = () => (
  <Icon>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2" />
  </Icon>
);

export const MoonIcon = () => (
  <Icon>
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z" />
  </Icon>
);

export const UploadIcon = () => (
  <Icon>
    <path d="M12 20V5M5 12l7-7 7 7" />
  </Icon>
);

export const FolderIcon = () => (
  <Icon>
    <path d="M3 5h7l2 3h9v11H3z" />
  </Icon>
);

export const ServerIcon = () => (
  <Icon>
    <path d="M3 4h18v7H3zM3 13h18v7H3zM7 7.5h.5M7 16.5h.5" />
  </Icon>
);

export const MenuIcon = () => (
  <Icon>
    <path d="M4 7h16M4 12h16M4 17h16" />
  </Icon>
);
