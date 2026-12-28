import type { ReactNode } from "react";

import { BorderBeam } from "./BorderBeam";

/** The card of the pages without a login. The beam moves while the browser is working. */
export function AuthCard({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <main id="main" className="login">
      <div className="login-card">
        {busy && <BorderBeam />}
        {children}
      </div>
    </main>
  );
}
