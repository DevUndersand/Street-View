import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import styles from './Modal.module.css';

interface ModalProps {
  /** id of the element that names the dialog (usually its heading). */
  labelledBy: string;
  /** Dialog ARIA role; defaults to 'dialog'. */
  role?: 'dialog' | 'alertdialog';
  /** Called for Esc, backdrop click and the close button. */
  onClose: () => void;
  header: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  /** Extra class placed on the dialog panel (for dialog-specific sizing). */
  className?: string;
  /** Extra class placed on the scrollable body (for dialog-specific spacing). */
  bodyClassName?: string;
  /** Lock the dialog to a set height (body scrolls on overflow) so it never resizes per tab/content. */
  fixedHeight?: boolean;
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Accessible modal shell rendered in a portal above the app: backdrop click and
 * Esc close, focus moves into the dialog and is trapped on Tab, body scroll is
 * locked while open, and focus returns to the opener on unmount.
 */
export function Modal({
  labelledBy,
  role = 'dialog',
  onClose,
  header,
  footer,
  children,
  wide,
  className,
  bodyClassName,
  fixedHeight,
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    dialogRef.current?.focus();

    const isTopmostModal = () => {
      const modals = document.querySelectorAll('[data-modal-dialog="true"]');
      return modals.length === 0 || modals[modals.length - 1] === dialogRef.current;
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTopmostModal()) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusables = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.closest('[hidden]') && !el.closest('[aria-hidden="true"]'),
      );
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusables[0] as HTMLElement;
      const last = focusables[focusables.length - 1] as HTMLElement;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
      restore?.focus?.();
    };
  }, []);

  return createPortal(
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeRef.current();
      }}
    >
      <div
        ref={dialogRef}
        data-modal-dialog="true"
        className={`${styles.dialog} ${wide ? styles.wide : ''} ${fixedHeight ? styles.fixed : ''} ${className ?? ''}`}
        role={role}
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
      >
        {header}
        <div className={`${styles.body} ${bodyClassName ?? ''}`}>{children}</div>
        {footer}
      </div>
    </div>,
    document.body,
  );
}
