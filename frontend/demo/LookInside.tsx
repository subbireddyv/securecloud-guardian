import { useEffect, useState, useSyncExternalStore } from "react";

import { Modal } from "../src/components/Modal";
import { hex } from "../src/crypto/bytes";
import { count, formatDate, formatSize } from "../src/format";
import { nodeName, NODES } from "../src/nodes";
import { server } from "./demo";
import type { StoredFile } from "./server/state";

const BYTES_SHOWN = 8;

async function describePiece(node: string, file: StoredFile): Promise<string> {
  if (!server.isUp(node)) return "Switched off";
  const piece = await server.pieceOn(node, file.id, 0);
  if (!piece) return "No piece. The node was off during the upload.";
  const start = hex(piece.subarray(0, BYTES_SHOWN)).replaceAll(/(..)(?=.)/g, "$1 ");
  return `${formatSize(piece.length)}: ${start}...`;
}

function Piece({ node, file }: { node: string; file: StoredFile }) {
  const version = useSyncExternalStore(server.subscribe, server.version);
  const [text, setText] = useState("...");
  useEffect(() => {
    let isCurrent = true;
    void describePiece(node, file).then((found) => {
      if (isCurrent) setText(found);
    });
    return () => {
      isCurrent = false;
    };
  }, [node, file, version]);
  return text;
}

/** Shows the data that the simulated server and nodes really hold. */
export function LookInside({ onClose }: { onClose: () => void }) {
  useSyncExternalStore(server.subscribe, server.version);
  const files = [...server.data.files.values()].filter(({ isReady }) => isReady).reverse();
  return (
    <Modal wide title="What the server and the nodes hold" onClose={onClose}>
      <p>
        No names and no readable content, only encrypted bytes. Any three of the five pieces rebuild the
        encrypted file, and only the browser of a person with access can unlock it.
      </p>
      {/* It can be focused, so the keyboard can scroll it. */}
      <div className="demo-inside" role="region" aria-label="Stored files" tabIndex={0}>
        {files.map((file) => (
          <section key={file.id} aria-labelledby={`file-${file.id}`}>
            <h3 id={`file-${file.id}`}>File {file.id.slice(0, 8)}</h3>
            <p className="quiet">
              {formatSize(file.size)}, uploaded {formatDate(file.createdAt)}, {count(file.chunkCount, "part")}
            </p>
            <dl>
              <div>
                <dt>Name</dt>
                <dd>{file.encryptedDetails.slice(0, 24)}... (encrypted)</dd>
              </div>
              {NODES.map((node) => (
                <div key={node}>
                  <dt>{nodeName(node)}</dt>
                  <dd><Piece node={node} file={file} /></dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        {files.length === 0 && <p>No files are stored.</p>}
      </div>
      <p className="quiet">For a file with more than one part, this shows the pieces of the first part.</p>
      <div className="dialog-actions">
        <button type="button" className="button" onClick={onClose}>
          Close
        </button>
      </div>
    </Modal>
  );
}
