import { useState, useSyncExternalStore } from "react";

import { Dialog } from "../src/components/Dialog";
import { nodeName, NODES } from "../src/nodes";
import { server } from "./demo";
import { LookInside } from "./LookInside";
import { BASE } from "./replace/router";

/** What only the demo can do: switch nodes off, look into them, and remove everything. */
export function NodeControls() {
  useSyncExternalStore(server.subscribe, server.version);
  const [open, setOpen] = useState<"inside" | "delete">();
  const close = () => {
    setOpen(undefined);
  };
  return (
    <div className="demo-controls">
      <p id="switch-title">Switch a node off and see that your files still open.</p>
      <div className="demo-nodes" role="group" aria-labelledby="switch-title">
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
      <div className="button-row">
        <button
          type="button"
          className="button is-soft"
          onClick={() => {
            setOpen("inside");
          }}
        >
          Look inside the nodes
        </button>
        <button
          type="button"
          className="button is-plain"
          onClick={() => {
            setOpen("delete");
          }}
        >
          Delete all demo data
        </button>
      </div>
      {open === "inside" && <LookInside onClose={close} />}
      {open === "delete" && (
        <Dialog
          title="Delete all demo data?"
          confirmLabel="Delete everything"
          danger
          onCancel={close}
          onConfirm={() => {
            void server.clear().then(() => {
              window.location.assign(`${BASE}/`);
            });
          }}
        >
          <p>
            This removes all accounts and files that the demo has stored in this browser. The demo then
            starts again from the beginning.
          </p>
        </Dialog>
      )}
    </div>
  );
}
