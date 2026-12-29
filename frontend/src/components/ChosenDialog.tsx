import type { Account } from "../api";
import { MAX_FILES_AT_ONCE, type Chosen } from "../chosenFiles";
import { chunkCount, MAX_UPLOAD_SIZE } from "../crypto/fileFormat";
import { plainName } from "../fileName";
import { count, formatSize, isLarge } from "../format";
import { FILE_LIMIT_TEXT } from "../uploads";
import { Modal } from "./Modal";

const SHOWN_NAMES = 5;
const FILES_PER_MINUTE = 60;
/** Each encrypted part of a file is a little larger than the part itself. */
const EXTRA_PER_CHUNK = 16;

function Names({ title, names }: { title: string; names: string[] }) {
  if (!names.length) return null;
  const more = names.length - SHOWN_NAMES;
  return (
    <div className="name-list">
      <strong>{title}</strong>
      <ul>
        {names.slice(0, SHOWN_NAMES).map((name, i) => (
          <li key={i}>{plainName(name)}</li>
        ))}
        {more > 0 && <li>and {more} more</li>}
      </ul>
    </div>
  );
}

function titleOf({ folders, files }: Chosen): string {
  const loose = files.some(({ folder }) => folder.length === 0);
  const [only] = folders;
  if (only === undefined) return "Upload these files?";
  if (loose) return "Upload these files and folders?";
  return folders.length === 1 ? `Upload the folder ${plainName(only)}?` : `Upload ${count(folders.length, "folder")}?`;
}

interface ChosenDialogProps {
  chosen: Chosen;
  account: Account | undefined;
  /** The open folder that everything goes into. */
  into: string[];
  onConfirm: (files: Chosen["files"]) => void;
  onCancel: () => void;
}

/** Says what is in a folder and what will be left out, before the first file is sent. */
export function ChosenDialog({ chosen, account, into, onConfirm, onCancel }: ChosenDialogProps) {
  const { files, folders, emptyFolders, refused, tooMany } = chosen;
  const fitting = files.filter(({ file }) => file.size <= MAX_UPLOAD_SIZE);
  const tooLarge = files.filter(({ file }) => file.size > MAX_UPLOAD_SIZE);
  const size = fitting.reduce((sum, { file }) => sum + file.size, 0);
  const needed = fitting.reduce((sum, { file }) => sum + file.size + chunkCount(file.size) * EXTRA_PER_CHUNK, 0);
  const free = account ? Math.max(0, account.limitBytes - account.usedBytes) : Infinity;
  const isFull = needed > free;
  const last = into.at(-1);

  return (
    <Modal title={titleOf(chosen)} onClose={onCancel}>
      <div className="chosen-facts">
        {folders.length > 1 && <p>{folders.map(plainName).join(", ")}</p>}
        <p>
          <strong>
            {count(fitting.length, "file")}, {formatSize(size)} in total.
          </strong>
          {last !== undefined && ` They go into the open folder ${plainName(last)}.`}
        </p>
        {tooMany && (
          <p className="problem">
            These are more than {MAX_FILES_AT_ONCE} files. Upload them in smaller parts.
          </p>
        )}
        {isFull && (
          <p className="problem">
            There is not enough space. This needs {formatSize(needed)}, and you have {formatSize(free)} left.
            Delete files you no longer need, or choose fewer files.
          </p>
        )}
        <Names
          title={`Too large, left out. ${FILE_LIMIT_TEXT}`}
          names={tooLarge.map(({ file, folder }) => [...folder, file.name].join("/"))}
        />
        <Names title="Left out, because the name or the depth is not allowed." names={refused} />
        <Names title="Empty folders are skipped." names={emptyFolders ?? []} />
        {emptyFolders === undefined && folders.length > 0 && (
          <p className="quiet">Empty folders are skipped. The browser does not say which ones they are.</p>
        )}
        {fitting.length > FILES_PER_MINUTE && (
          <p className="quiet">
            The server takes {FILES_PER_MINUTE} new files per minute, so this needs about{" "}
            {Math.ceil(fitting.length / FILES_PER_MINUTE)} minutes. Keep this page open.
          </p>
        )}
        {fitting.some(({ file }) => isLarge(file.size)) && (
          <p className="quiet">
            Some files are large. For a file of 400 MB your browser may need about 2 GB of memory.
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="button is-plain" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          disabled={tooMany || isFull || fitting.length === 0}
          onClick={() => {
            onConfirm(fitting);
          }}
        >
          Upload {count(fitting.length, "file")}
        </button>
      </div>
    </Modal>
  );
}
