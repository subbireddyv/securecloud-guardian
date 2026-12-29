import { useCallback, useEffect, useRef, useState } from "react";

import type { Account, ListedFile, Session } from "./api";
import { savedName } from "./fileName";
import { saveToDisk } from "./saveToDisk";

function without<T>(all: Record<string, T>, id: string): Record<string, T> {
  return Object.fromEntries(Object.entries(all).filter(([key]) => key !== id));
}

/** The files that this user can open, and what is happening to them. */
export function useFiles(
  session: Session,
  onError: (error: unknown) => string,
  /** A change of this value loads the list again. */
  reloadKey: string | undefined,
) {
  const [files, setFiles] = useState<ListedFile[]>();
  /** The files that came with the last refresh. They slide into the list. */
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const known = useRef<Set<string>>(undefined);
  const [account, setAccount] = useState<Account>();
  const [listProblem, setListProblem] = useState<string>();
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [downloads, setDownloads] = useState<Record<string, { done: number; total: number }>>({});

  const refresh = useCallback(
    () =>
      Promise.all([session.listFiles(), session.account()]).then(
        ([list, current]) => {
          const before = known.current;
          const isNew = ({ id }: ListedFile) => before !== undefined && !before.has(id);
          setFresh(new Set(list.filter(isNew).map(({ id }) => id)));
          known.current = new Set(list.map(({ id }) => id));
          setFiles(list);
          setAccount(current);
          setListProblem(undefined);
        },
        (error: unknown) => {
          if (!session.closed.aborted) setListProblem(onError(error));
        },
      ),
    [session, onError],
  );

  useEffect(() => {
    void refresh();
  }, [refresh, reloadKey]);

  const attempt = async (file: ListedFile, action: () => Promise<void>) => {
    setProblems((all) => without(all, file.id));
    try {
      await action();
    } catch (error) {
      if (session.closed.aborted) return;
      const problem = onError(error);
      setProblems((all) => ({ ...all, [file.id]: problem }));
    }
  };

  const download = (file: ListedFile) =>
    attempt(file, async () => {
      const total = file.opened?.details.chunks ?? 1;
      setDownloads((all) => ({ ...all, [file.id]: { done: 0, total } }));
      try {
        const { details, content } = await session.download(file, (done) => {
          setDownloads((all) => ({ ...all, [file.id]: { done, total } }));
        });
        saveToDisk(content, savedName(details.name), session.closed);
      } finally {
        setDownloads((all) => without(all, file.id));
      }
    });

  const remove = (file: ListedFile) =>
    attempt(file, async () => {
      await session.deleteFile(file.id);
      await refresh();
    });

  const [deleting, setDeleting] = useState<{ done: number; total: number }>();

  /** Deletes the files one after the other. A file that fails stays, with the reason next to it. */
  const removeAll = async (all: ListedFile[]) => {
    for (const [done, file] of all.entries()) {
      if (session.closed.aborted) return;
      setDeleting({ done, total: all.length });
      await attempt(file, () => session.deleteFile(file.id));
    }
    setDeleting(undefined);
    if (!session.closed.aborted) await refresh();
  };

  return { files, fresh, account, listProblem, problems, downloads, refresh, download, remove, removeAll, deleting };
}

export type FilesState = ReturnType<typeof useFiles>;
