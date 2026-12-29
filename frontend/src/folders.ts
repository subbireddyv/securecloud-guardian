import type { ListedFile } from "./api";

export interface Folder {
  name: string;
  /** Every file inside, also in the folders below. */
  files: ListedFile[];
}

const isInside = (file: ListedFile, path: string[]) => path.every((name, i) => file.folder[i] === name);

export function filesInside(files: ListedFile[], path: string[]): ListedFile[] {
  return files.filter((file) => isInside(file, path));
}

/** What a person sees after opening the folder at this path. */
export function openFolder(files: ListedFile[], path: string[]): { folders: Folder[]; files: ListedFile[] } {
  const inside = filesInside(files, path);
  const folders = new Map<string, ListedFile[]>();
  for (const file of inside) {
    const name = file.folder[path.length];
    if (name !== undefined) folders.set(name, [...(folders.get(name) ?? []), file]);
  }
  return {
    folders: [...folders]
      .map(([name, found]) => ({ name, files: found }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })),
    files: inside.filter((file) => file.folder.length === path.length),
  };
}

/** A folder is gone when its last file is gone. Then the nearest one above it is shown. */
export function existingPath(files: ListedFile[], path: string[]): string[] {
  let known = path;
  while (known.length && !filesInside(files, known).length) known = known.slice(0, -1);
  return known;
}
