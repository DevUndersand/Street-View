import { useEffect, useRef, type RefObject } from 'react';

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shared modal accessibility hook: moves focus into `containerRef` when active,
 * traps Tab/Shift+Tab inside it, calls `onClose` on Escape, locks body scroll,
 * and restores focus to the previously focused element on cleanup.
 */
export function useModalFocusTrap(
  containerRef: RefObject<HTMLElement>,
  active: boolean,
  onClose?: () => void,
): void {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!active) return;
    const container = containerRef.current;
    if (!container) return;

    const restore = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    container.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      const modals = document.querySelectorAll('[data-modal-dialog="true"]');
      if (modals.length > 0 && modals[modals.length - 1] !== container) return;

      if (event.key === 'Escape' && closeRef.current) {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const focusables = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.closest('[hidden]') && !el.closest('[aria-hidden="true"]'),
      );
      if (focusables.length === 0) {
        event.preventDefault();
        container.focus();
        return;
      }
      const first = focusables[0] as HTMLElement;
      const last = focusables[focusables.length - 1] as HTMLElement;
      const current = document.activeElement;
      if (event.shiftKey) {
        if (current === first || current === container || !container.contains(current)) {
          event.preventDefault();
          last.focus();
        }
      } else if (current === last) {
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
  }, [active, containerRef]);
}
