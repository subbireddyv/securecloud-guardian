import { useEffect, useRef, useState } from "react";

import type { Session, UploadProgress } from "./api";
import { MAX_UPLOAD_SIZE } from "./crypto/fileFormat";
import { useLeaveWarning } from "./leaving";

export interface Upload {
  id: number;
  name: string;
  size: number;
  state: "waiting" | "working" | "saved" | "failed" | "cancelled";
  progress?: UploadProgress;
  problem?: string;
}

export const isRunning = ({ state }: Upload) => state === "waiting" || state === "working";

/** Uploads files one after the other, so memory use does not grow with their number. */
export function useUploads(
  session: Session,
  onEnded: () => void,
  onError: (error: unknown) => string,
) {
  const [uploads, setUploads] = useState<Upload[]>([]);
  const queue = useRef(Promise.resolve());
  const lastId = useRef(0);
  const stops = useRef(new Map<number, AbortController>());
  const busy = uploads.some(isRunning);
  useLeaveWarning(busy);

  useEffect(() => {
    const abandon = () => {
      session.abandonUploads();
    };
    window.addEventListener("pagehide", abandon);
    return () => {
      window.removeEventListener("pagehide", abandon);
    };
  }, [session]);

  const update = (id: number, changes: Partial<Upload>) => {
    setUploads((all) => all.map((item) => (item.id === id ? { ...item, ...changes } : item)));
  };

  const run = async (id: number, file: File, stop: AbortSignal) => {
    if (stop.aborted || session.closed.aborted) return;
    update(id, { state: "working" });
    try {
      await session.upload(
        file,
        file.name,
        (progress) => {
          update(id, { progress });
        },
        stop,
      );
      update(id, { state: "saved" });
    } catch (error) {
      if (session.closed.aborted) return;
      if (stop.aborted) update(id, { state: "cancelled" });
      else update(id, { state: "failed", problem: onError(error) });
    } finally {
      stops.current.delete(id);
    }
    onEnded();
  };

  const add = (files: File[]) => {
    for (const file of files) {
      lastId.current += 1;
      const id = lastId.current;
      const item = { id, name: file.name, size: file.size };
      if (file.size > MAX_UPLOAD_SIZE) {
        const problem = "This file is too large. The limit is 400 MB for each file.";
        setUploads((all) => [...all, { ...item, state: "failed", problem }]);
        continue;
      }
      const stop = new AbortController();
      stops.current.set(id, stop);
      setUploads((all) => [...all, { ...item, state: "waiting" }]);
      queue.current = queue.current.then(() => run(id, file, stop.signal));
    }
  };

  const cancel = (id: number) => {
    stops.current.get(id)?.abort();
    setUploads((all) =>
      all.map((item) =>
        item.id === id && item.state === "waiting" ? { ...item, state: "cancelled" } : item,
      ),
    );
  };

  const clearFinished = () => {
    setUploads((all) => all.filter(isRunning));
  };

  return { uploads, busy, add, cancel, clearFinished };
}
