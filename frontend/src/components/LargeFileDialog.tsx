import { Dialog } from "./Dialog";

interface LargeFileDialogProps {
  action: "Upload" | "Download";
  onConfirm: () => void;
  onCancel: () => void;
}

export function LargeFileDialog({ action, onConfirm, onCancel }: LargeFileDialogProps) {
  return (
    <Dialog
      title="This is a large file"
      confirmLabel={`${action} anyway`}
      onConfirm={onConfirm}
      onCancel={onCancel}
    >
      <p>
        Your browser locks and unlocks files in its own memory. For a file of 512 MB it may need
        about 2 GB. Close other tabs first, or this page may stop working.
      </p>
    </Dialog>
  );
}
