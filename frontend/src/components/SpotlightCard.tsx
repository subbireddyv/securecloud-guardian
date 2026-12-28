import type { MouseEvent, ReactNode } from "react";

function followMouse({ currentTarget, clientX, clientY }: MouseEvent<HTMLElement>): void {
  const box = currentTarget.getBoundingClientRect();
  currentTarget.style.setProperty("--spot-x", `${String(clientX - box.left)}px`);
  currentTarget.style.setProperty("--spot-y", `${String(clientY - box.top)}px`);
}

/** A card with a soft light under the mouse. */
export function SpotlightCard({ children }: { children: ReactNode }) {
  return (
    <li className="spotlight-card" onMouseMove={followMouse}>
      {children}
    </li>
  );
}
