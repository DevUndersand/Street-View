import type { CSSProperties, ReactNode, RefObject } from 'react';
import styles from './HomeScreen.module.css';
import { useDeskDrag } from './useDeskDrag';

interface HomeWindowProps {
  title: string;
  width: number;
  /** Desk-relative position; null uses the default CSS placement (Calendar). */
  left: number | null;
  top: number | null;
  zIndex: number;
  collapsed: boolean;
  /** True for the topmost open window so the Kinetic titlebar highlights it. */
  focused?: boolean;
  /** Calendar uses the default top-right anchoring until dragged. */
  anchoredDefault?: boolean;
  deskRef: RefObject<HTMLDivElement>;
  onRaise: () => void;
  onMove: (left: number, top: number) => void;
  onToggleCollapse: () => void;
  onClose: () => void;
  children: ReactNode;
}

/**
 * One floating glass app window: title bar with drag grip, collapse chevron
 * and close x. Dragging moves the window and clamps it inside the desk.
 */
export function HomeWindow({
  title,
  width,
  left,
  top,
  zIndex,
  collapsed,
  focused = false,
  anchoredDefault = false,
  deskRef,
  onRaise,
  onMove,
  onToggleCollapse,
  onClose,
  children,
}: HomeWindowProps) {
  const { elementRef, dragging, startDrag } = useDeskDrag<HTMLElement>({
    deskRef,
    onStart: onRaise,
    onMove,
  });

  const positioned = left !== null && top !== null;
  const effectiveTop = top ?? 30;
  const style = {
    '--hub-window-width': `${width}px`,
    zIndex,
    maxHeight: `calc(100% - ${Math.round(effectiveTop) + 8}px)`,
    ...(positioned ? { left: Math.round(left), top: Math.round(top), right: 'auto' } : null),
  } as CSSProperties;

  const className = [
    styles.win,
    anchoredDefault ? styles.calWin : styles.appWin,
    collapsed ? styles.collapsed : '',
    focused ? styles.winFocused : '',
    dragging ? styles.dragging : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section
      ref={elementRef}
      className={className}
      style={style}
      aria-label={`${title} window`}
      onPointerDownCapture={onRaise}
    >
      <div className={styles.winBar} onPointerDown={startDrag}>
        <span className={styles.grip} aria-hidden="true" />
        <span className={styles.winTitle}>{title}</span>
        <span className={styles.winTools}>
          <button
            type="button"
            className={styles.tool}
            aria-label={collapsed ? 'Expand window' : 'Collapse window'}
            title="Collapse / expand"
            onClick={onToggleCollapse}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 6l4 4 4-4" />
            </svg>
          </button>
          <button
            type="button"
            className={`${styles.tool} ${styles.toolClose}`}
            aria-label="Close window"
            title="Close"
            onClick={onClose}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 4l8 8M12 4l-8 8" />
            </svg>
          </button>
        </span>
      </div>
      <div className={styles.winBody} hidden={collapsed}>
        {children}
      </div>
    </section>
  );
}
