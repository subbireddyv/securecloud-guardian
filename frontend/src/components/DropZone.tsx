import { useEffect, useState, type DragEvent } from "react";

import { UploadIcon } from "./icons";

interface DropZoneProps {
  /** Why uploading is not possible now. */
  blocked: string | undefined;
  onFiles: (files: File[]) => void;
}

function droppedFiles(event: DragEvent): { files: File[]; hasFolder: boolean } {
  const items = [...event.dataTransfer.items].filter(({ kind }) => kind === "file");
  const hasFolder = items.some((item) => item.webkitGetAsEntry()?.isDirectory);
  return { files: hasFolder ? [] : [...event.dataTransfer.files], hasFolder };
}

export function DropZone({ blocked, onFiles }: DropZoneProps) {
  const [over, setOver] = useState(false);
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
        if (blocked) return;
        const { files, hasFolder } = droppedFiles(event);
        setProblem(hasFolder ? "Folders cannot be uploaded. Drop the files inside it." : undefined);
        if (files.length) onFiles(files);
      }}
    >
      <span className="drop-icon">
        <UploadIcon />
      </span>
      <strong>{blocked ? "Uploads are paused" : over ? "Let go to upload" : "Drop files here"}</strong>
      <p>{blocked ?? problem ?? "Locked before they leave your browser. Up to 512 MB each."}</p>
    </div>
  );
}
