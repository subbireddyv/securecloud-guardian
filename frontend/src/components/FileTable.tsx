import type { ListedFile } from "../api";
import { plainName, realType } from "../fileName";
import { formatDate, formatSize } from "../format";
import { fileSafety, NODES_TO_READ } from "../nodes";
import { FileName } from "./FileName";
import { CheckIcon, CrossIcon, WarningIcon } from "./icons";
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

interface FileRowProps {
  file: ListedFile;
  isOwner: boolean;
  /** Undefined if the state of the nodes is unknown. */
  up: string[] | undefined;
  download: { done: number; total: number } | undefined;
  problem: string | undefined;
  onDownload: () => void;
  onDelete: () => void;
}

function FileRow({ file, isOwner, up, download, problem, onDownload, onDelete }: FileRowProps) {
  const details = file.opened?.details;
  const label = details ? plainName(details.name) : "the damaged file";
  return (
    <TableRow className="file-row">
      <TableRowHeader>
        <div className="file-title">
          <TypeBadge name={details?.name} />
          <div className="file-facts">
            <span className="file-name">{details ? <FileName name={details.name} /> : "This file cannot be read"}</span>
            <small className="quiet">
              {details ? formatDate(file.createdAt) : "Its name or key was damaged or changed."}
            </small>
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
      <TableCell className="file-access">{isOwner ? "Your file" : `From ${file.senderUsername}`}</TableCell>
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
          {isOwner && (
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
  /** Undefined while the list is loading. */
  files: ListedFile[] | undefined;
  userId: string;
  up: string[] | undefined;
  downloads: Record<string, { done: number; total: number }>;
  problems: Record<string, string>;
  onDownload: (file: ListedFile) => void;
  onDelete: (file: ListedFile) => void;
}

export function FileTable({ files, userId, up, downloads, problems, onDownload, onDelete }: FileTableProps) {
  if (files?.length === 0) return null;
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
    <Table aria-labelledby="list">
      <TableHeader columns={["Name", "Size", "Access", "Pieces", "Actions"]} />
      <TableBody>
        {files.map((file) => (
          <FileRow
            key={file.id}
            file={file}
            isOwner={file.senderId === userId}
            up={up}
            download={downloads[file.id]}
            problem={problems[file.id]}
            onDownload={() => {
              onDownload(file);
            }}
            onDelete={() => {
              onDelete(file);
            }}
          />
        ))}
      </TableBody>
    </Table>
  );
}
