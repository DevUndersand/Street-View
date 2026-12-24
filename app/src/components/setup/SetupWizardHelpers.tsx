import { useEffect, useState, type ReactNode } from 'react';
import { DEFAULT_ACCENT_COLOR, type CharacterRecord } from '@/characters/bible';
import { readPlaceImageBlob } from '@/city/placeImages';
import { platform } from '@/platform';
import { normalizeHex, withAlpha } from '@/ui/theme';
import type { GenerationTask } from '@/wizard/generationPass';
import type { RunPlaceImage } from '@/wizard/setup';
import styles from './SetupWizard.module.css';

export function CollapsibleCastGroup({
  title,
  children,
  leading,
  groupLabel,
  note,
  defaultOpen = true,
}: {
  title: string;
  children: ReactNode;
  leading?: ReactNode;
  groupLabel?: string;
  note?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className={styles.castGroup}>
      <button
        type="button"
        className={styles.castGroupToggle}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.castGroupHeading}>
          {leading}
          <h4 className={styles.castGroupTitle}>{title}</h4>
        </span>
        <span className={styles.castGroupAside}>
          {note ? <span className={styles.castGroupNote}>{note}</span> : null}
          <span
            className={`${styles.castGroupChevron} ${open ? styles.castGroupChevronOpen : ''}`}
            aria-hidden="true"
          >
            ▾
          </span>
        </span>
      </button>
      {open && (
        <div
          className={styles.castGroupBody}
          role={groupLabel ? 'group' : undefined}
          aria-label={groupLabel}
        >
          {children}
        </div>
      )}
    </section>
  );
}

export type GenerateTaskStatus = 'pending' | 'active' | 'done';

/** Expandable branch of the Generate plan tree (Places batches, Characters). */
export function GeneratePlanBranch({
  groupId,
  title,
  meta,
  status,
  statusText,
  marker,
  children,
}: {
  groupId: string;
  title: string;
  meta: string;
  status: GenerateTaskStatus;
  statusText: string;
  marker: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const listId = `generate-group-${groupId}`;
  return (
    <li
      className={`${styles.generateBranch} ${
        status === 'active' ? styles.generateBranchActive : ''
      } ${status === 'done' ? styles.generateBranchDone : ''}`}
      data-group-id={groupId}
      data-status={status}
    >
      <button
        type="button"
        className={styles.generateBranchToggle}
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className={`${styles.generateChevron} ${open ? styles.generateChevronOpen : ''}`}
          aria-hidden="true"
        >
          ▾
        </span>
        <span className={styles.generateMarker} aria-hidden="true">
          {marker}
        </span>
        <span className={styles.generateItemCopy}>
          <span className={styles.generateItemHead}>
            <span className={styles.generateItemTitle}>{title}</span>
            <span className={styles.generateItemStatus}>{statusText}</span>
          </span>
          <span className={styles.generateItemDesc}>{meta}</span>
        </span>
      </button>
      {open && (
        <ul
          id={listId}
          className={styles.generateChildren}
          aria-label={`${title} generation tasks`}
        >
          {children}
        </ul>
      )}
    </li>
  );
}

/** Preview for a run-only place background: data URL upload or read-only library file. */
export function RunPlaceImagePreview({
  placeId,
  image,
  alt,
}: {
  placeId: string;
  image: RunPlaceImage;
  alt: string;
}) {
  const [libraryUrl, setLibraryUrl] = useState<string | null>(null);
  useEffect(() => {
    setLibraryUrl(null);
    if (image.dataUrl || !image.file) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    readPlaceImageBlob(platform.places, placeId, image.file)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setLibraryUrl(objectUrl);
      })
      .catch(() => {
        /* missing library image - show the empty placeholder */
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [placeId, image.dataUrl, image.file]);
  const src = image.dataUrl ?? libraryUrl;
  if (!src) return <span className={styles.placeBgEmpty} aria-hidden="true" />;
  return <img src={src} alt={alt} />;
}

export function characterName(record: Pick<CharacterRecord, 'id' | 'bible'>): string {
  return record.bible.name.trim() || record.id;
}

/** Human-readable target for one Generate request (buttons, notices, labels). */
export function generationTaskTarget(task: GenerationTask): string {
  switch (task.stage) {
    case 'places':
      return `minor characters for ${task.title}`;
    case 'homes':
      return `home for ${task.title}`;
    case 'seasonEvents':
      return 'opening-season events';
    case 'characters':
      return `schedule & calendar for ${task.title}`;
    case 'specialDays':
      return `special-day overrides for ${task.title}`;
    case 'summaries':
      return `summary for ${task.title}`;
    case 'opening':
      return 'opening narration';
  }
}

export function CastListSidebar({
  characters,
  selectedId,
  onSelect,
  paneLabel,
  listLabel,
  itemLabel,
  isEdited,
}: {
  characters: readonly CharacterRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  paneLabel: string;
  listLabel: string;
  itemLabel: (name: string) => string;
  isEdited?: (record: CharacterRecord) => boolean;
}) {
  return (
    <ul className={styles.castList} aria-label={listLabel} data-pane={paneLabel}>
      {characters.map((record) => {
        const name = characterName(record);
        const accent = normalizeHex(record.bible.accentColor) ?? DEFAULT_ACCENT_COLOR;
        const initial = (name[0] ?? '?').toUpperCase();
        const meta = [
          record.bible.age !== null ? `Age ${record.bible.age}` : null,
          record.bible.pronouns.trim() || null,
        ]
          .filter(Boolean)
          .join(' · ');
        const edited = isEdited ? isEdited(record) : false;
        const active = selectedId === record.id;
        return (
          <li key={record.id}>
            <button
              type="button"
              className={`${styles.castListItem} ${active ? styles.castListItemOn : ''}`}
              onClick={() => onSelect(record.id)}
              aria-pressed={active}
              aria-label={itemLabel(name)}
            >
              <span
                className={styles.avatarSmall}
                style={{
                  color: accent,
                  borderColor: withAlpha(accent, 0.45),
                  background: withAlpha(accent, 0.14),
                }}
                aria-hidden="true"
              >
                {initial}
              </span>
              <span className={styles.castItemCopy}>
                <span className={styles.castItemName}>
                  {name}
                  {edited && <span className={styles.editedBadge}>Edited</span>}
                </span>
                {meta && <span className={styles.castItemMeta}>{meta}</span>}
                <span className={styles.castItemBio}>
                  {record.bible.bio.trim() || 'No bio yet.'}
                </span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
