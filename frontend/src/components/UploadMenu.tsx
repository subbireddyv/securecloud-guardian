import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { fromField, type Chosen } from "../chosenFiles";
import { FileIcon, FolderIcon } from "./icons";

/** Phones and browsers without this can only choose files. */
const CAN_CHOOSE_FOLDERS =
  typeof HTMLInputElement !== "undefined" && "webkitdirectory" in HTMLInputElement.prototype;

interface UploadMenuProps {
  className: string;
  disabled: boolean;
  children: ReactNode;
  /** For the tests, because the page has this menu twice. */
  name: string;
  onChosen: (chosen: Chosen) => void;
}

/** A button that opens a small menu to choose files or a folder. */
export function UploadMenu({ className, disabled, children, name, onChosen }: UploadMenuProps) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);
  const id = useId();

  const items = () => [...(box.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];

  useEffect(() => {
    if (!open) return;
    box.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const closeOutside = (event: Event) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const all = items();
    const position = all.indexOf(document.activeElement as HTMLElement);
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (event.key === "Escape") close();
    else if (step) all[(position + step + all.length) % all.length]?.focus();
    else return;
    event.preventDefault();
  };

  const input = (ref: typeof fileInput, kind: string, forFolder: boolean) => (
    <input
      ref={ref}
      type="file"
      multiple
      hidden
      data-testid={`${name}-${kind}`}
      {...(forFolder && { webkitdirectory: "" })}
      onChange={(event) => {
        const chosen = fromField(event.target.files ?? []);
        // Lets the same file be chosen again.
        event.target.value = "";
        if (chosen.files.length || chosen.refused.length) onChosen(chosen);
      }}
    />
  );

  const item = (Icon: typeof FolderIcon, text: string, ref: typeof fileInput) => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={() => {
        close();
        ref.current?.click();
      }}
    >
      <Icon /> {text}
    </button>
  );

  return (
    <div ref={box} className="upload-menu">
      <button
        ref={trigger}
        type="button"
        className={className}
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => {
          setOpen(!open);
        }}
      >
        {children}
      </button>
      {open && (
        <div id={id} role="menu" aria-label="What to upload" className="upload-choices" onKeyDown={onKeyDown}>
          {item(FileIcon, "Choose files", fileInput)}
          {CAN_CHOOSE_FOLDERS && item(FolderIcon, "Choose a folder", folderInput)}
        </div>
      )}
      {input(fileInput, "input", false)}
      {CAN_CHOOSE_FOLDERS && input(folderInput, "folder-input", true)}
    </div>
  );
}
