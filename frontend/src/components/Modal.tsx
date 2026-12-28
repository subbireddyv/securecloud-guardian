import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

interface ModalProps {
  title: ReactNode;
  wide?: boolean;
  children: ReactNode;
  onClose: () => void;
}

/** The browser's own dialog keeps the keyboard inside and closes with Escape. */
export function Modal({ title, wide, children, onClose }: ModalProps) {
  const element = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  // A layout effect closes the dialog while it is still in the page. Only then does the
  // browser give the focus back to the button that opened it.
  useLayoutEffect(() => {
    const dialog = element.current;
    dialog?.showModal();
    return () => {
      dialog?.close();
    };
  }, []);

  return (
    <dialog
      ref={element}
      className={`dialog ${wide ? "is-wide" : ""}`}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h2 id={titleId}>{title}</h2>
      {children}
    </dialog>
  );
}
