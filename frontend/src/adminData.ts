import { useCallback, useEffect, useState } from "react";

import { ApiError, type Session } from "./api";

export interface AdminPageProps {
  session: Session;
  onError: (error: unknown) => string;
}

/** Loads something for an admin page, and loads it again after each change. */
export function useAdminData<T>(
  { session, onError }: AdminPageProps,
  /** Must stay the same function between renders. */
  load: (session: Session) => Promise<T>,
) {
  const [data, setData] = useState<T>();
  const [loadProblem, setLoadProblem] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const [done, setDone] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(
    () =>
      load(session).then(
        (loaded) => {
          setData(loaded);
          setLoadProblem(undefined);
        },
        (error: unknown) => {
          if (!session.closed.aborted) setLoadProblem(onError(error));
        },
      ),
    [session, onError, load],
  );

  useEffect(() => {
    void refresh();
  }, [refresh]);

  /** Runs a change and says when it is done. */
  const change = async (action: () => Promise<void>, message: string) => {
    setBusy(true);
    setProblem(undefined);
    setDone("");
    try {
      await action();
      setDone(message);
    } catch (error) {
      if (session.closed.aborted) return;
      const isGone = error instanceof ApiError && error.code === "not_found";
      setProblem(isGone ? "Somebody else changed this at the same time. Look at the new list." : onError(error));
    }
    await refresh();
    setBusy(false);
  };

  return { data, loadProblem, problem, done, busy, refresh, change };
}
