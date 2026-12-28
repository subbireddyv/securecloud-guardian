import type { ComponentProps } from "react";

import type { Link as RealLink } from "../../src/components/Link";
import { BASE, goTo } from "./router";

/** The link of the real app, with the folder of the demo in its address. */
export function Link({ href, ...props }: ComponentProps<typeof RealLink>) {
  return (
    <a
      {...props}
      href={BASE + href}
      onClick={(event) => {
        // Leave "open in a new tab" to the browser.
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        goTo(href);
      }}
    />
  );
}
