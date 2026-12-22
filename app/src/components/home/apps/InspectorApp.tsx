import { useState } from 'react';
import { resolveCityTag } from '@/city/cityTag';
import { useUI } from '@/store/uiStore';
import { formatDayDate, formatLongDateNoYear, formatSlot, rentDueDate, rentDueDay, runDate } from '../hubFormat';
import styles from '../HomeScreen.module.css';
import type { AppProps } from './appShared';

type TreeLeaf = string | number | boolean | null;
type TreeValue = TreeLeaf | TreeValue[] | { [key: string]: TreeValue };
type TreeBranchValue = TreeValue[] | { [key: string]: TreeValue };

const INSPECTOR_DEFAULT_EXPANDED = [
  '',
  'live',
  'save',
  'save.clock',
  'save.snapshot',
  'save.snapshot.protagonist',
  'save.snapshot.protagonist.stats',
  'save.snapshot.apartment',
  'save.storyFacts',
];

function isTreeBranch(value: TreeValue): value is TreeBranchValue {
  return typeof value === 'object' && value !== null;
}

function treeEntries(value: TreeBranchValue): [string, TreeValue][] {
  if (Array.isArray(value)) return value.map((item, index) => [`[${index}]`, item]);
  return Object.entries(value).filter(([, item]) => item !== undefined);
}

function treeSummary(value: TreeBranchValue): string {
  const count = Array.isArray(value) ? value.length : Object.keys(value).length;
  return Array.isArray(value) ? `[${count}]` : `{${count}}`;
}

function leafKind(value: TreeLeaf): 'string' | 'number' | 'boolean' | 'null' {
  if (typeof value === 'string') return 'string';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'boolean';
  return 'null';
}

function leafText(value: TreeLeaf): string {
  if (typeof value === 'string') return `"${value}"`;
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return 'null';
}

const TREE_LEAF_CLASS: Record<ReturnType<typeof leafKind>, string | undefined> = {
  string: styles.treeString,
  number: styles.treeNumber,
  boolean: styles.treeBoolean,
  null: styles.treeNull,
};

function TreeNode({
  label,
  value,
  path,
  depth,
  expanded,
  onToggle,
}: {
  label: string;
  value: TreeValue;
  path: string;
  depth: number;
  expanded: Set<string>;
  onToggle: (path: string) => void;
}) {
  if (!isTreeBranch(value)) {
    const kind = leafKind(value);
    if (typeof value === 'string' && value.length > 90) {
      const open = expanded.has(path);
      return (
        <li role="treeitem" aria-expanded={open} className={styles.treeLongLeaf}>
          <button
            type="button"
            className={styles.treeToggle}
            aria-expanded={open}
            onClick={() => onToggle(path)}
          >
            <svg
              className={`${styles.treeChevron} ${open ? styles.treeChevronOpen : ''}`}
              viewBox="0 0 16 16"
              aria-hidden="true"
            >
              <path d="M6 4l4 4-4 4" />
            </svg>
            <span className={styles.treeKey}>{label}</span>
            <span className={styles.treeColon}>:</span>
            <span className={`${styles.treeValuePreview} ${styles.treeString}`}>
              {`"${value.slice(0, 80)}…"`}
            </span>
            <span className={styles.treeSummary}>{value.length} chars</span>
          </button>
          {open && <div className={`${styles.treeLongValue} ${styles.treeString}`}>{value}</div>}
        </li>
      );
    }
    return (
      <li role="treeitem" className={styles.treeLeaf}>
        <span className={styles.treeKey}>{label}</span>
        <span className={styles.treeColon}>:</span>
        <span className={`${styles.treeValue} ${TREE_LEAF_CLASS[kind] ?? ''}`}>
          {leafText(value)}
        </span>
      </li>
    );
  }
  const entries = treeEntries(value);
  const open = expanded.has(path);
  return (
    <li role="treeitem" aria-expanded={open} className={styles.treeBranch}>
      <button
        type="button"
        className={`${styles.treeToggle} ${depth === 0 ? styles.treeRootRow : ''}`}
        aria-expanded={open}
        onClick={() => onToggle(path)}
      >
        <svg
          className={`${styles.treeChevron} ${open ? styles.treeChevronOpen : ''}`}
          viewBox="0 0 16 16"
          aria-hidden="true"
        >
          <path d="M6 4l4 4-4 4" />
        </svg>
        <span className={styles.treeKey}>{label}</span>
        <span className={styles.treeSummary}>{treeSummary(value)}</span>
      </button>
      {open && entries.length > 0 && (
        <ul role="group" className={styles.treeGroup}>
          {entries.map(([key, child]) => (
            <TreeNode
              key={key}
              label={key}
              value={child}
              path={path ? `${path}.${key}` : key}
              depth={depth + 1}
              expanded={expanded}
              onToggle={onToggle}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

/** Live state explorer: expandable tree of the full current save. */
export function InspectorApp({ save, cityName }: AppProps) {
  const engineConnected = useUI((s) => s.engineConnected);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(INSPECTOR_DEFAULT_EXPANDED));
  const snapshot = save.snapshot;
  const nowDate = runDate(snapshot.startDate, save.clock.day);
  const homeName = resolveCityTag(snapshot.apartment.name.trim() || 'Apartment', cityName);
  const data = {
    live: {
      date: formatLongDateNoYear(nowDate),
      slot: formatSlot(save.clock.slot),
      home: homeName,
      rentDueDay: rentDueDay(save.clock.day),
      rentDueDate: formatDayDate(rentDueDate(snapshot.startDate, save.clock.day)),
      engineConnected,
    },
    save,
  } as unknown as TreeValue;

  const toggle = (path: string): void => {
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  return (
    <div className={`${styles.appScreen} ${styles.inspectorScreen}`}>
      <div className={styles.appHead}>
        <span className={styles.appSub}>live state</span>
      </div>
      <div className={`${styles.appCard} ${styles.treeCard}`}>
        <ul role="tree" aria-label="Save state" className={styles.tree}>
          <TreeNode
            label="state"
            value={data}
            path=""
            depth={0}
            expanded={expanded}
            onToggle={toggle}
          />
        </ul>
      </div>
    </div>
  );
}
