import { Fragment, type ReactNode } from "react";

import type { ListedFile } from "../api";
import { plainName, realType } from "../fileName";
import { count, formatDate, formatSize } from "../format";
import type { Folder } from "../folders";
import { fileSafety, NODES_TO_READ } from "../nodes";
import { FileName } from "./FileName";
import { CheckIcon, CrossIcon, FolderIcon, WarningIcon } from "./icons";
import { Skeleton } from "./Skeleton";
import { Table, TableBody, TableCell, TableHeader, TableRow, TableRowHeader } from "./Table";

const COLORS: Record<string, string> = {
  MP4: "cyan", MOV: "cyan", MKV: "cyan", WEBM: "cyan", MP3: "cyan", WAV: "cyan",
  JPG: "purple", JPEG: "purple", PNG: "purple", GIF: "purple", WEBP: "purple", SVG: "purple",
  PDF: "red",
  XLSX: "green", XLS: "green", CSV: "green", ODS: "green",
  DOCX: "blue", DOC: "blue", TXT: "blue", MD: "blue", ODT: "blue",
};

function TypeBadge({ name }: { name: string | undefined }) {
  const type = name === undefined ? undefined : realType(name);
  return <span className={`type is-${COLORS[type ?? ""] ?? "gray"}`}>{type ?? "?"}</span>;
}

function Pieces({ file, up }: { file: ListedFile; up: string[] | undefined }) {
  if (!file.opened) {
    return (
      <span className="pieces is-bad">
        <CrossIcon /> Damaged
      </span>
    );
  }
  if (!up) return <span className="pieces">Unknown</span>;
  const { reachable, stored } = fileSafety(file.missingPieces, up);
  const [look, Icon, note] =
    stored < NODES_TO_READ
      ? (["bad", CrossIcon, "Lost, too few are left"] as const)
      : reachable < NODES_TO_READ
        ? (["bad", CrossIcon, "Opens when more nodes are back"] as const)
        : reachable === NODES_TO_READ
          ? (["warning", WarningIcon, "Opens, but no spare piece"] as const)
          : (["good", CheckIcon, "Safe"] as const);
  return (
    <>
      <span className={`pieces is-${look}`}>
        <Icon /> {reachable} of 5
      </span>
      <small className="quiet">{note}</small>
    </>
  );
}

interface FolderRowProps {
  folder: Folder;
  isNew: boolean;
  onOpen: () => void;
  onDelete: () => void;
}

function FolderRow({ folder: { name, files }, isNew, onOpen, onDelete }: FolderRowProps) {
  const label = plainName(name);
  const size = files.reduce((sum, file) => sum + (file.opened?.details.size ?? file.size), 0);
  return (
    <TableRow className={`file-row folder-row ${isNew ? "is-new" : ""}`}>
      <TableRowHeader>
        <div className="file-title">
          <span className="type is-folder">
            <FolderIcon />
          </span>
          <div className="file-facts">
            <button type="button" className="file-name link-button" onClick={onOpen}>
              <FileName name={name} />
              <span className="visually-hidden">, open the folder</span>
            </button>
            <small className="quiet">{count(files.length, "file")}</small>
          </div>
        </div>
      </TableRowHeader>
      <TableCell className="file-size">{formatSize(size)}</TableCell>
      <TableCell className="file-access">Each file on its own</TableCell>
      <TableCell className="file-pieces" />
      <TableCell className="file-actions">
        <div>
          <button type="button" className="button is-soft" onClick={onOpen}>
            Open<span className="visually-hidden"> {label}</span>
          </button>
          <button type="button" className="button is-plain" onClick={onDelete}>
            Delete folder<span className="visually-hidden"> {label}</span>
          </button>
        </div>
      </TableCell>
    </TableRow>
  );
}

/** Where a found file is, because a search looks in all folders. */
function Place({ file: { folder, folderLost } }: { file: ListedFile }) {
  if (folderLost) return <small className="quiet">Its folder was damaged or changed.</small>;
  if (!folder.length) return null;
  return (
    <small className="file-place">
      In{" "}
      {folder.map((name, depth) => (
        <Fragment key={depth}>
          {depth > 0 && " / "}
          <FileName name={name} />
        </Fragment>
      ))}
    </small>
  );
}

interface FileRowProps {
  file: ListedFile;
  isNew: boolean;
  showPlace: boolean;
  senderNote: ReactNode;
  /** Undefined if the state of the nodes is unknown. */
  up: string[] | undefined;
  download: { done: number; total: number } | undefined;
  problem: string | undefined;
  onDownload: () => void;
  onShare: (() => void) | undefined;
  onDelete: (() => void) | undefined;
}

/** The names of the people if there are few, so the owner sees at once who has access. */
function Access({ file: { sharedWith } }: { file: ListedFile }) {
  if (!sharedWith.length) return "Only you";
  return sharedWith.length > 3 ? `You and ${count(sharedWith.length, "other")}` : `You, ${sharedWith.join(", ")}`;
}

function FileRow({ file, isNew, showPlace, senderNote, up, download, problem, onDownload, onShare, onDelete }: FileRowProps) {
  const details = file.opened?.details;
  const label = details ? plainName(details.name) : "the damaged file";
  return (
    <TableRow className={`file-row ${isNew ? "is-new" : ""}`}>
      <TableRowHeader>
        <div className="file-title">
          <TypeBadge name={details?.name} />
          <div className="file-facts">
            <span className="file-name">{details ? <FileName name={details.name} /> : "This file cannot be read"}</span>
            <small className="quiet">
              {details ? formatDate(file.createdAt) : "Its name or key was damaged or changed."}
            </small>
            {(showPlace || file.folderLost) && <Place file={file} />}
            {download && (
              <span className="file-progress">
                <progress max={download.total} value={download.done} aria-label={`Unlocking ${label}`} />
                <small>
                  {download.done} of {download.total} parts unlocked
                </small>
              </span>
            )}
            <div role="alert">
              {problem && (
                <p className="problem">
                  <WarningIcon /> {problem}
                </p>
              )}
            </div>
          </div>
        </div>
      </TableRowHeader>
      <TableCell className="file-size">{formatSize(details?.size ?? file.size)}</TableCell>
      <TableCell className="file-access">
        {onShare ? <Access file={file} /> : `From ${file.sender.username}`}
        {senderNote}
      </TableCell>
      <TableCell className="file-pieces">
        <Pieces file={file} up={up} />
      </TableCell>
      <TableCell className="file-actions">
        <div>
          {details && (
            // Not "disabled" during a download, because that would take the keyboard focus away.
            <button
              type="button"
              className="button is-soft"
              aria-disabled={download !== undefined}
              onClick={() => {
                if (!download) onDownload();
              }}
            >
              Download<span className="visually-hidden"> {label}</span>
            </button>
          )}
          {onShare && details && (
            <button type="button" className="button is-plain" onClick={onShare}>
              Share<span className="visually-hidden"> {label}</span>
            </button>
          )}
          {onDelete && (
            <button type="button" className="button is-plain" onClick={onDelete}>
              Delete<span className="visually-hidden"> {label}</span>
            </button>
          )}
        </div>
      </TableCell>
    </TableRow>
  );
}

interface FileTableProps {
  /** The folders in the open folder. Only the owner has folders. */
  folders?: Folder[];
  onOpenFolder?: (folder: Folder) => void;
  onDeleteFolder?: (folder: Folder) => void;
  /** Says under each file in which folder it is. */
  showPlace?: boolean;
  fresh?: ReadonlySet<string>;
  /** Undefined while the list is loading. */
  files: ListedFile[] | undefined;
  up: string[] | undefined;
  downloads: Record<string, { done: number; total: number }>;
  problems: Record<string, string>;
  /** Shown next to the name of the sender. */
  senderNote?: (file: ListedFile) => ReactNode;
  onDownload: (file: ListedFile) => void;
  /** Only for the owner. */
  onShare?: (file: ListedFile) => void;
  onDelete?: (file: ListedFile) => void;
}

export function FileTable({
  folders = [],
  onOpenFolder,
  onDeleteFolder,
  showPlace = false,
  fresh,
  files,
  up,
  downloads,
  problems,
  senderNote,
  onDownload,
  onShare,
  onDelete,
}: FileTableProps) {
  if (files?.length === 0 && !folders.length) return null;
  if (!files) {
    return (
      <div className="panel loading-rows">
        <span className="visually-hidden">Unlocking your file names</span>
        {[1, 2, 3].map((row) => (
          <Skeleton key={row} />
        ))}
      </div>
    );
  }
  return (
    <Table className="file-table" aria-labelledby="list">
      <TableHeader columns={["Name", "Size", "Access", "Pieces", "Actions"]} />
      <TableBody>
        {folders.map((folder) => (
          <FolderRow
            key={`folder ${folder.name}`}
            folder={folder}
            isNew={folder.files.every(({ id }) => fresh?.has(id))}
            onOpen={() => onOpenFolder?.(folder)}
            onDelete={() => onDeleteFolder?.(folder)}
          />
        ))}
        {files.map((file) => (
          <FileRow
            key={file.id}
            file={file}
            isNew={fresh?.has(file.id) ?? false}
            showPlace={showPlace}
            senderNote={senderNote?.(file)}
            up={up}
            download={downloads[file.id]}
            problem={problems[file.id]}
            onDownload={() => {
              onDownload(file);
            }}
            onShare={
              onShare &&
              (() => {
                onShare(file);
              })
            }
            onDelete={
              onDelete &&
              (() => {
                onDelete(file);
              })
            }
          />
        ))}
      </TableBody>
    </Table>
  );
}
