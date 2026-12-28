import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { nodeName, NODES } from "../src/nodes";
import { server } from "./demo";
import { LookInside } from "./LookInside";
import { BASE } from "./replace/router";

/** The note, the switches of the nodes and the reset button. It stays in view on every page. */
export function DemoBar() {
  useSyncExternalStore(server.subscribe, server.version);
  const bar = useRef<HTMLElement>(null);
  const [isOpen, setOpen] = useState(false);
  const [looking, setLooking] = useState(false);

  // The page keeps this much space free, so the bar never covers anything.
  useEffect(() => {
    const element = bar.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      document.documentElement.style.setProperty("--demo-bar", `${String(element.offsetHeight)}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);

  return (
    <aside ref={bar} className="demo-bar" aria-label="Demo">
      <div className="demo-note">
        <p>
          <strong>Demo:</strong> everything runs in your browser. The server and nodes are simulated. Do
          not use private files.
        </p>
        <button
          type="button"
          className="button is-plain demo-open"
          aria-expanded={isOpen}
          aria-controls="demo-controls"
          onClick={() => {
            setOpen(!isOpen);
          }}
        >
          Controls
        </button>
      </div>
      <div id="demo-controls" className={`demo-controls ${isOpen ? "is-open" : ""}`}>
        <div className="demo-nodes" role="group" aria-label="Switch storage nodes off and on">
          {NODES.map((node) => {
            const isUp = server.isUp(node);
            return (
              <button
                key={node}
                type="button"
                role="switch"
                aria-checked={isUp}
                onClick={() => {
                  server.switchNode(node, !isUp);
                }}
              >
                {nodeName(node)} <span aria-hidden="true">{isUp ? "on" : "off"}</span>
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="button is-soft"
          onClick={() => {
            setLooking(true);
          }}
        >
          Look inside the nodes
        </button>
        <button
          type="button"
          className="button is-plain"
          onClick={() => {
            // Everything is in the memory of the page, so loading it again removes it.
            window.location.assign(`${BASE}/login`);
          }}
        >
          Reset the demo
        </button>
      </div>
      {looking && (
        <LookInside
          onClose={() => {
            setLooking(false);
          }}
        />
      )}
    </aside>
  );
}
