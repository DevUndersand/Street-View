import { useId } from 'react';
import { Modal } from '@/components/ui/Modal';
import primitives from '@/styles/primitives.module.css';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Reusable accessible confirmation modal for destructive or discard actions.
 */
export function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = true,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const headingId = useId();

  return (
    <Modal
      labelledBy={headingId}
      role="alertdialog"
      onClose={onCancel}
      header={
        <div className={primitives.dialogHeader}>
          <h2 id={headingId} className={primitives.dialogTitle}>
            {title}
          </h2>
          <button
            type="button"
            className={primitives.dialogClose}
            aria-label="Close"
            onClick={onCancel}
          >
            <span aria-hidden="true">×</span>
          </button>
        </div>
      }
      footer={
        <div className={primitives.dialogFooter}>
          <button type="button" className={primitives.btnGhost} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={danger ? primitives.btnDangerSolid : primitives.btnPrimary}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      }
    >
      <p style={{ margin: 0, color: 'var(--ink-dim)', lineHeight: 1.55 }}>{message}</p>
    </Modal>
  );
}
