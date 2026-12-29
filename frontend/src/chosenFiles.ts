import { isSafeFolder, isSafeFolderName } from "./crypto/folder";

export interface ChosenFile {
  file: File;
  /** The names of the folders around the file, from the top down. */
  folder: string[];
}

/** What a person dropped or chose, before anything is uploaded. */
export interface Chosen {
  files: ChosenFile[];
  /** The folders themselves, without the ones inside them. */
  folders: string[];
  /** Undefined if the browser does not tell. It lists only files when a folder is chosen. */
  emptyFolders: string[] | undefined;
  /** Files that are left out because of a name that is not allowed. */
  refused: string[];
  /** The rest was not even looked at. */
  tooMany: boolean;
}

export const MAX_FILES_AT_ONCE = 2000;

/** Some systems save "é" as two characters. Both forms must mean the same folder. */
const sameForm = (name: string) => name.normalize("NFC");

function add(chosen: Chosen, file: File, folder: string[]): void {
  if (chosen.files.length >= MAX_FILES_AT_ONCE) {
    chosen.tooMany = true;
    return;
  }
  const isSafe = isSafeFolderName(file.name) && (folder.length === 0 || isSafeFolder(folder));
  if (isSafe) chosen.files.push({ file, folder });
  else chosen.refused.push([...folder, file.name].join("/"));
}

/** From a file field. A device that cannot choose folders gives files without a path. */
export function fromField(files: Iterable<File>): Chosen {
  const chosen: Chosen = { files: [], folders: [], emptyFolders: undefined, refused: [], tooMany: false };
  const folders = new Set<string>();
  for (const file of files) {
    const folder = file.webkitRelativePath.split("/").slice(0, -1).map(sameForm);
    if (folder[0] !== undefined) folders.add(folder[0]);
    add(chosen, file, folder);
  }
  return { ...chosen, folders: [...folders] };
}

const fileOf = (entry: FileSystemFileEntry) =>
  new Promise<File>((resolve, reject) => {
    entry.file(resolve, reject);
  });

async function entriesOf(folder: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  const reader = folder.createReader();
  const all: FileSystemEntry[] = [];
  for (;;) {
    // The browser gives a large folder in parts. An empty part is the end.
    const part = await new Promise<FileSystemEntry[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!part.length) return all;
    all.push(...part);
  }
}

async function walk(chosen: Chosen, entry: FileSystemEntry, folder: string[]): Promise<void> {
  if (chosen.tooMany) return;
  if (entry.isFile) {
    add(chosen, await fileOf(entry as FileSystemFileEntry), folder);
    return;
  }
  const inside = [...folder, sameForm(entry.name)];
  if (!isSafeFolder(inside as unknown)) {
    chosen.refused.push(inside.join("/"));
    return;
  }
  const entries = await entriesOf(entry as FileSystemDirectoryEntry);
  if (!entries.length) chosen.emptyFolders?.push(inside.join("/"));
  for (const child of entries) await walk(chosen, child, inside);
}

/** Call this inside the drop event. The browser forgets the dropped things right after it. */
export async function fromDrop(data: DataTransfer): Promise<Chosen> {
  const entries = [...data.items]
    .filter(({ kind }) => kind === "file")
    .map((item) => item.webkitGetAsEntry());
  if (!entries.some((entry) => entry?.isDirectory)) return fromField(data.files);
  const chosen: Chosen = { files: [], folders: [], emptyFolders: [], refused: [], tooMany: false };
  for (const entry of entries) {
    if (!entry) continue;
    if (entry.isDirectory) chosen.folders.push(sameForm(entry.name));
    await walk(chosen, entry, []);
  }
  return chosen;
}
