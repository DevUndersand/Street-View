import { useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react';

interface UseDeskDragOptions {
  /** The desk/backdrop area that windows are clamped inside. */
  deskRef: RefObject<HTMLDivElement>;
  /** Called when a drag starts (used to focus/raise the window). */
  onStart?: () => void;
  /** New desk-relative left/top for the dragged element (already clamped). */
  onMove: (left: number, top: number) => void;
}

/**
 * Pointer dragging for the phone widget and floating app windows.
 * - Ignores drags that start on buttons or form controls.
 * - Disabled on narrow screens (<= 860px), where windows stack.
 * - Clamps the dragged element inside the desk/backdrop bounds.
 */
export function useDeskDrag<T extends HTMLElement = HTMLElement>({
  deskRef,
  onStart,
  onMove,
}: UseDeskDragOptions) {
  const elementRef = useRef<T>(null);
  const [dragging, setDragging] = useState(false);
  const onMoveRef = useRef(onMove);
  onMoveRef.current = onMove;
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;

  const startDrag = (event: ReactPointerEvent<HTMLElement>): void => {
    if (event.button !== 0) return;
    if (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 860px)').matches
    ) {
      return;
    }
    const target = event.target;
    if (target instanceof Element && target.closest('button, a, input, textarea, select, label')) {
      return;
    }
    const element = elementRef.current;
    const desk = deskRef.current;
    if (!element || !desk) return;

    const rect = element.getBoundingClientRect();
    const deskRect = desk.getBoundingClientRect();
    // Unmeasurable (e.g. hidden or jsdom without layout): do not start a drag.
    if (rect.width <= 0 || deskRect.width <= 0 || deskRect.height <= 0) return;

    const startLeft = rect.left - deskRect.left;
    const startTop = rect.top - deskRect.top;
    const maxLeft = Math.max(0, deskRect.width - rect.width);
    const maxTop = Math.max(0, deskRect.height - rect.height);
    const startClientX = event.clientX;
    const startClientY = event.clientY;

    onStartRef.current?.();
    setDragging(true);
    event.preventDefault();

    const handleMove = (moveEvent: PointerEvent): void => {
      const left = Math.min(maxLeft, Math.max(0, startLeft + moveEvent.clientX - startClientX));
      const top = Math.min(maxTop, Math.max(0, startTop + moveEvent.clientY - startClientY));
      onMoveRef.current(left, top);
    };
    const handleEnd = (): void => {
      setDragging(false);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleEnd);
      window.removeEventListener('pointercancel', handleEnd);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleEnd);
    window.addEventListener('pointercancel', handleEnd);
  };

  return { elementRef, dragging, startDrag };
}
