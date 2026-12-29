import { useEffect, useState } from "react";

import { fromDrop, type Chosen } from "../chosenFiles";
import { MAX_UPLOAD_SIZE } from "../crypto/fileFormat";
import { formatSize } from "../format";
import { UploadIcon } from "./icons";
import { UploadMenu } from "./UploadMenu";

interface DropZoneProps {
  /** Why uploading is not possible now. */
  blocked: string | undefined;
  onChosen: (chosen: Chosen) => void;
}

export function DropZone({ blocked, onChosen }: DropZoneProps) {
  const [over, setOver] = useState(false);
  const [reading, setReading] = useState(false);
  const [problem, setProblem] = useState<string>();

  useEffect(() => {
    // A file dropped next to the zone would replace the page, and the keys would be gone.
    const stop = (event: Event) => {
      event.preventDefault();
    };
    window.addEventListener("dragover", stop);
    window.addEventListener("drop", stop);
    return () => {
      window.removeEventListener("dragover", stop);
      window.removeEventListener("drop", stop);
    };
  }, []);

  const read = async (data: DataTransfer) => {
    setReading(true);
    setProblem(undefined);
    try {
      onChosen(await fromDrop(data));
    } catch {
      setProblem("The browser could not read what you dropped. Try again.");
    }
    setReading(false);
  };

  const title = over ? "Let go to upload" : "Drop files or folders here, or click to choose";
  return (
    <div
      className={`drop-zone ${over && !blocked ? "is-over" : ""}`}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = blocked ? "none" : "copy";
        setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        if (!blocked) void read(event.dataTransfer);
      }}
    >
      <span className="drop-icon">
        <UploadIcon />
      </span>
      <UploadMenu name="drop" className="drop-button" disabled={blocked !== undefined} onChosen={onChosen}>
        {blocked ? "Uploads are paused" : reading ? "Reading the folder..." : title}
      </UploadMenu>
      <p role="status">
        {blocked ?? problem ?? `Locked before they leave your browser. Up to ${formatSize(MAX_UPLOAD_SIZE)} each.`}
      </p>
    </div>
  );
}
