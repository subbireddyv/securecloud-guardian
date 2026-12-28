import { CheckIcon } from "./icons";
import { Problem } from "./Problem";

/** What came out of the last change on an admin page. */
export function ChangeResult({ problem, done }: { problem: string | undefined; done: string }) {
  return (
    <div className="change-result">
      <Problem text={problem} />
      <p role="status" className="done">
        {done && (
          <>
            <CheckIcon /> {done}
          </>
        )}
      </p>
    </div>
  );
}
