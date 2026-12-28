import type { ReactNode } from "react";

import { Modal } from "./Modal";

interface DialogProps {
  title: string;
  confirmLabel: string;
  danger?: boolean;
  children: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Asks one question. */
export function Dialog({ title, confirmLabel, danger, children, onConfirm, onCancel }: DialogProps) {
  return (
    <Modal title={title} onClose={onCancel}>
      {children}
      <div className="dialog-actions">
        <button type="button" className="button is-plain" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className={`button ${danger ? "is-danger" : ""}`} onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </Modal>
  );
}
