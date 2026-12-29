import { useEffect, useRef, useState } from "react";

import { ApiError, type Session, type UploadProgress } from "./api";
import type { ChosenFile } from "./chosenFiles";
import { MAX_UPLOAD_SIZE } from "./crypto/fileFormat";
import { formatSize } from "./format";
import { useLeaveWarning } from "./leaving";

export interface Upload {
  id: number;
  name: string;
  size: number;
  state: "waiting" | "working" | "saved" | "failed" | "cancelled";
  progress?: UploadProgress;
  problem?: string;
  /** The files that were chosen together. They are shown as one line. */
  batch?: { id: number; name: string };
  /** The server takes only some new files per minute. The upload goes on by itself. */
  paused?: boolean;
}

export const isRunning = ({ state }: Upload) => state === "waiting" || state === "working";

const PAUSE_MS = 5000;
const REFRESH_MS = 5000;
export const FILE_LIMIT_TEXT = `The limit is ${formatSize(MAX_UPLOAD_SIZE)} for each file.`;

function pause(stop: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, PAUSE_MS);
    stop.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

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
  /** Kept until the upload is saved, so a failed one can be tried again. */
  const sources = useRef(new Map<number, ChosenFile>());
  const lastRefresh = useRef(0);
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

  const send = async (id: number, { file, folder }: ChosenFile, stop: AbortSignal, wait: boolean) => {
    for (;;) {
      try {
        const onProgress = (progress: UploadProgress) => {
          update(id, { progress, paused: false });
        };
        await session.upload(file, file.name, onProgress, stop, folder);
        return;
      } catch (error) {
        const isLimit = error instanceof ApiError && error.code === "too_many_requests";
        if (!isLimit || !wait) throw error;
        update(id, { paused: true });
        await pause(AbortSignal.any([stop, session.closed]));
        stop.throwIfAborted();
      }
    }
  };

  const run = async (id: number, source: ChosenFile, stop: AbortSignal, isLast: boolean, wait: boolean) => {
    if (!stop.aborted && !session.closed.aborted) {
      update(id, { state: "working" });
      try {
        await send(id, source, stop, wait);
        sources.current.delete(id);
        update(id, { state: "saved" });
      } catch (error) {
        if (session.closed.aborted) return;
        if (stop.aborted) update(id, { state: "cancelled" });
        else update(id, { state: "failed", problem: onError(error) });
      }
    }
    stops.current.delete(id);
    if (session.closed.aborted) return;
    // Asking for the whole list after each of many files would be slow.
    if (isLast || Date.now() - lastRefresh.current > REFRESH_MS) {
      lastRefresh.current = Date.now();
      onEnded();
    }
  };

  const enqueue = (items: [id: number, source: ChosenFile][], wait: boolean) => {
    items.forEach(([id, source], index) => {
      const stop = new AbortController();
      stops.current.set(id, stop);
      const isLast = index === items.length - 1;
      queue.current = queue.current.then(() => run(id, source, stop.signal, isLast, wait));
    });
  };

  /** With a name, all files are shown together as one line. */
  const add = (chosen: ChosenFile[], batchName?: string) => {
    const batch = batchName === undefined ? undefined : { id: lastId.current + 1, name: batchName };
    const added: Upload[] = [];
    const accepted: [number, ChosenFile][] = [];
    for (const source of chosen) {
      lastId.current += 1;
      const id = lastId.current;
      const { name, size } = source.file;
      const item = { id, name, size, ...(batch && { batch }) };
      if (size > MAX_UPLOAD_SIZE) {
        added.push({ ...item, state: "failed", problem: `This file is too large. ${FILE_LIMIT_TEXT}` });
      } else {
        added.push({ ...item, state: "waiting" });
        accepted.push([id, source]);
        sources.current.set(id, source);
      }
    }
    setUploads((all) => [...all, ...added]);
    enqueue(accepted, batch !== undefined);
  };

  const cancel = (ids: number[]) => {
    for (const id of ids) {
      stops.current.get(id)?.abort();
      sources.current.delete(id);
    }
    setUploads((all) =>
      all.map((item) =>
        ids.includes(item.id) && item.state === "waiting" ? { ...item, state: "cancelled" } : item,
      ),
    );
  };

  const tryAgain = (ids: number[]) => {
    const again = ids.flatMap((id): [number, ChosenFile][] => {
      const source = sources.current.get(id);
      return source ? [[id, source]] : [];
    });
    const waiting = new Set(again.map(([id]) => id));
    setUploads((all) =>
      all.map((item) => {
        if (!waiting.has(item.id)) return item;
        const { id, name, size, batch } = item;
        return { id, name, size, ...(batch && { batch }), state: "waiting" };
      }),
    );
    enqueue(again, true);
  };

  const clearFinished = () => {
    for (const { id } of uploads.filter((item) => !isRunning(item))) sources.current.delete(id);
    setUploads((all) => all.filter(isRunning));
  };

  return { uploads, busy, add, cancel, tryAgain, clearFinished };
}
