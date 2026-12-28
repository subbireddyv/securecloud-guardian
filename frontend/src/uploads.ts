import { useEffect, useRef, useState } from "react";

import type { Session, UploadProgress } from "./api";
import { MAX_FILE_SIZE } from "./crypto/fileFormat";
import { describeError, sessionEnded } from "./messages";

export interface Upload {
  id: number;
  name: string;
  size: number;
  state: "waiting" | "working" | "saved" | "failed";
  progress?: UploadProgress;
  problem?: string;
}

/** Uploads files one after the other, so memory use does not grow with their number. */
export function useUploads(
  session: Session,
  onSaved: () => void,
  onSessionEnded: (message: string) => void,
) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const queue = useRef(Promise.resolve());
  const lastId = useRef(0);
  const busy = uploads.some(({ state }) => state === "waiting" || state === "working");

  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
    };
  }, [busy]);

  const update = (id: number, changes: Partial<Upload>) => {
    setUploads((all) => all.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  };

  const run = async (id: number, file: File) => {
    update(id, { state: "working" });
    try {
      await session.upload(file, file.name, (progress) => {
        update(id, { progress });
      });
      update(id, { state: "saved" });
      onSaved();
    } catch (error) {
      const problem = describeError(error);
      update(id, { state: "failed", problem });
      if (sessionEnded(error)) onSessionEnded(problem);
    }
  };

  const add = (files: File[]) => {
    for (const file of files) {
      lastId.current += 1;
      const id = lastId.current;
      const item = { id, name: file.name, size: file.size };
      if (file.size > MAX_FILE_SIZE) {
        const problem = "This file is too large. The limit is 512 MB for each file.";
        setUploads((all) => [...all, { ...item, state: "failed", problem }]);
        continue;
      }
      setUploads((all) => [...all, { ...item, state: "waiting" }]);
      queue.current = queue.current.then(() => run(id, file));
    }
  };

  const clearFinished = () => {
    setUploads((all) => all.filter(({ state }) => state === "waiting" || state === "working"));
  };

  return { uploads, busy, add, clearFinished };
}
