import { useEffect, useState, type ChangeEvent, type ReactNode } from 'react';
import { ColorField } from '@/components/settings/ColorField';
import {
  AGE_RANGE,
  BACKGROUND_FIELDS,
  BIBLE_LIMITS,
  CHARACTER_ID_MAX,
  DEFAULT_ACCENT_COLOR,
  DEMEANOR_FIELDS,
  MOOD_IDS,
  MOOD_LABELS,
  PERSONALITY_FIELDS,
  ROMANCE_FIELDS,
  STAT_IDS,
  STAT_LABELS,
  slugifyCharacterId,
  type CharacterBackground,
  type CharacterBible,
  type CharacterDemeanor,
  type CharacterErrors,
  type CharacterPersonality,
  type CharacterRenderHeight,
  type CharacterRomance,
  type StatId,
} from '@/characters/bible';
import { normalizeHex } from '@/ui/theme';
import { CharacterAvatar, CharacterImage } from './CharacterImages';
import { ImageGenWorkshopModal } from './ImageGenWorkshopModal';
import { RenderHeightModal } from './RenderHeightModal';
import type { EditorEntry, ImageSlot } from './types';
import styles from './CharactersScreen.module.css';

interface CharacterEditorProps {
  entry: EditorEntry;
  /** Validation errors of the current draft (shown only when showErrors is true). */
  errors: CharacterErrors;
  showErrors: boolean;
  dirty: boolean;
  saving: boolean;
  duplicating: boolean;
  onChangeBible: (updater: (draft: CharacterBible) => CharacterBible) => void;
  /** Add (or replace) the image for one slot: a mood sprite or the home background. */
  onAddImages: (files: File[], slot: ImageSlot) => void;
  onRemoveImage: (imageKey: string) => void;
  onChangeRenderHeight: (next: CharacterRenderHeight) => void;
  onSave: () => void;
  onDuplicate: () => void;
  onOpenFolder: () => void;
  onExport: () => void;
  onRevert: () => void;
  onDelete: () => void;
  exporting: boolean;
  /** Manually editable folder id and its validation error. */
  draftId: string;
  idError?: string;
  onChangeId: (value: string) => void;
}

type GroupId = 'core' | 'images' | 'background' | 'personality' | 'demeanor' | 'romance' | 'stats';

const INITIAL_OPEN: Record<GroupId, boolean> = {
  core: true,
  images: false,
  background: false,
  personality: false,
  demeanor: false,
  romance: false,
  stats: false,
};

function errorGroups(errors: CharacterErrors): GroupId[] {
  const groups = new Set<GroupId>();
  for (const key of Object.keys(errors)) {
    if (key.startsWith('background.')) groups.add('background');
    else if (key.startsWith('personality.')) groups.add('personality');
    else if (key.startsWith('demeanorByCompany.')) groups.add('demeanor');
    else if (key.startsWith('romance.')) groups.add('romance');
    else if (key === 'statPreference') groups.add('stats');
    else groups.add('core');
  }
  return [...groups];
}

/* ------------------------------------------------------------ field shells */

interface FieldShellProps {
  id: string;
  label: string;
  error?: string;
  required?: boolean;
  className?: string;
  children: ReactNode;
}

function FieldShell({ id, label, error, required, className, children }: FieldShellProps) {
  return (
    <div className={`${styles.field} ${className ?? ''}`}>
      <label htmlFor={id} className={styles.fieldLabel}>
        {label}
        {required && (
          <span className={styles.req} aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>
      {children}
      {error && (
        <p id={`${id}-error`} className={styles.fieldError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

interface TextFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  maxLength?: number;
  error?: string;
  required?: boolean;
  placeholder?: string;
  className?: string;
}

function TextField({
  id,
  label,
  value,
  onChange,
  maxLength,
  error,
  required,
  placeholder,
  className,
}: TextFieldProps) {
  return (
    <FieldShell id={id} label={label} error={error} required={required} className={className}>
      <input
        id={id}
        className={`${styles.input} ${error ? styles.invalid : ''}`}
        type="text"
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldShell>
  );
}

interface TextAreaFieldProps extends TextFieldProps {
  rows?: number;
}

function TextAreaField({
  id,
  label,
  value,
  onChange,
  maxLength,
  error,
  required,
  placeholder,
  className,
  rows = 2,
}: TextAreaFieldProps) {
  return (
    <FieldShell id={id} label={label} error={error} required={required} className={className}>
      <textarea
        id={id}
        className={`${styles.textarea} ${error ? styles.invalid : ''}`}
        value={value}
        rows={rows}
        maxLength={maxLength}
        placeholder={placeholder}
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
    </FieldShell>
  );
}

interface GroupProps {
  id: GroupId;
  title: string;
  open: boolean;
  onToggle: () => void;
  hasError?: boolean;
  badge?: string;
  children: ReactNode;
}

function Group({ id, title, open, onToggle, hasError, badge, children }: GroupProps) {
  return (
    <section className={styles.group} aria-labelledby={`char-group-${id}-title`}>
      <h3 className={styles.groupHeading}>
        <button
          type="button"
          className={styles.groupToggle}
          aria-expanded={open}
          aria-controls={`char-group-${id}-body`}
          onClick={onToggle}
        >
          <span id={`char-group-${id}-title`} className={styles.groupTitle}>
            {title}
          </span>
          {badge !== undefined && (
            <span className={styles.groupBadge} aria-hidden="true">
              {badge}
            </span>
          )}
          {hasError && <span className={styles.groupErrorDot} aria-hidden="true" />}
          <span
            className={`${styles.groupChevron} ${open ? styles.groupChevronOpen : ''}`}
            aria-hidden="true"
          >
            ▾
          </span>
        </button>
      </h3>
      <div id={`char-group-${id}-body`} className={styles.groupBody} hidden={!open}>
        {children}
      </div>
    </section>
  );
}

/* -------------------------------------------------------------- field lists */

/**
 * Editor for one character: header with save/duplicate/open folder/revert/delete,
 * and the grouped bible fields as collapsible blocks (only Core & identity is
 * expanded at first; blocks with validation errors open automatically).
 */
export function CharacterEditor({
  entry,
  errors,
  showErrors,
  dirty,
  saving,
  duplicating,
  onChangeBible,
  onAddImages,
  onRemoveImage,
  onChangeRenderHeight,
  onSave,
  onDuplicate,
  onOpenFolder,
  onExport,
  onRevert,
  onDelete,
  exporting,
  draftId,
  idError,
  onChangeId,
}: CharacterEditorProps) {
  const { draft, images } = entry;
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>(INITIAL_OPEN);
  const [imageGenOpen, setImageGenOpen] = useState(false);
  const [renderHeightOpen, setRenderHeightOpen] = useState(false);

  const errorList = showErrors ? Object.keys(errors) : [];
  const idErrorShown = showErrors ? idError : undefined;
  const errorCount = errorList.length + (idErrorShown ? 1 : 0);

  // Open any collapsed block that holds a validation error.
  useEffect(() => {
    if (!showErrors || Object.keys(errors).length === 0) return;
    const needed = errorGroups(errors);
    setOpenGroups((previous) => {
      let changed = false;
      const next = { ...previous };
      for (const group of needed) {
        if (!next[group]) {
          next[group] = true;
          changed = true;
        }
      }
      return changed ? next : previous;
    });
  }, [errors, showErrors]);

  const toggleGroup = (id: GroupId) =>
    setOpenGroups((previous) => ({ ...previous, [id]: !previous[id] }));

  const fieldError = (path: string): string | undefined => (showErrors ? errors[path] : undefined);
  const groupHasError = (id: GroupId): boolean =>
    showErrors && (errorGroups(errors).includes(id) || (id === 'core' && Boolean(idError)));

  const patchTop = (
    patch: Partial<
      Pick<
        CharacterBible,
        'name' | 'age' | 'birthday' | 'pronouns' | 'accentColor' | 'appearance' | 'bio'
      >
    >,
  ) => onChangeBible((previous) => ({ ...previous, ...patch }));

  const patchBackground = (key: keyof CharacterBackground, value: string) =>
    onChangeBible((previous) => ({
      ...previous,
      background: { ...previous.background, [key]: value },
    }));

  const patchPersonality = (key: keyof CharacterPersonality, value: string) =>
    onChangeBible((previous) => ({
      ...previous,
      personality: { ...previous.personality, [key]: value },
    }));

  const patchDemeanor = (key: keyof CharacterDemeanor, value: string) =>
    onChangeBible((previous) => ({
      ...previous,
      demeanorByCompany: { ...previous.demeanorByCompany, [key]: value },
    }));

  const patchRomance = (key: keyof CharacterRomance, value: string) =>
    onChangeBible((previous) => ({ ...previous, romance: { ...previous.romance, [key]: value } }));

  /** A character has exactly one preferred stat: choosing another moves the selection. */
  const chooseStat = (id: StatId) =>
    onChangeBible((previous) => ({ ...previous, statPreference: id }));

  const handleUpload = (event: ChangeEvent<HTMLInputElement>, slot: ImageSlot) => {
    const input = event.currentTarget;
    const files = input.files ? Array.from(input.files) : [];
    if (files.length > 0) onAddImages(files, slot);
    try {
      input.value = '';
    } catch {
      /* some browsers disallow programmatic reset — harmless */
    }
  };

  const homeImage = images.find((image) => image.kind === 'home');

  return (
    <div className={styles.editor}>
      <header className={styles.editorHead}>
        <div className={styles.identity}>
          <CharacterAvatar entry={entry} />
          <div className={styles.identityText}>
            <h2 className={styles.editorName}>{draft.name.trim() || 'New character'}</h2>
          </div>
        </div>
        <div className={styles.editorActions}>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={onSave}
            disabled={saving || duplicating || !dirty}
          >
            {saving ? 'Saving…' : 'Save character'}
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onDuplicate}
            disabled={saving || duplicating}
            title="Duplicate this character with its images as a new draft"
          >
            {duplicating ? 'Duplicating…' : 'Duplicate'}
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onOpenFolder}
            disabled={!entry.saved || saving || duplicating}
            title={
              entry.saved
                ? 'Open this character’s folder in your file manager'
                : 'Save the character first to create its folder'
            }
          >
            Open folder
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={onExport}
            disabled={!entry.saved || dirty || saving || duplicating || exporting}
            title={
              !entry.saved
                ? 'Save the character first to export it'
                : dirty
                  ? 'Save your changes first to export the latest version'
                  : 'Export this character as a .zip archive'
            }
          >
            {exporting ? 'Exporting…' : 'Export character .zip'}
          </button>
          {entry.saved ? (
            <>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={onRevert}
                disabled={saving || duplicating || !dirty}
              >
                Revert
              </button>
              <button
                type="button"
                className={styles.btnGhostDanger}
                onClick={onDelete}
                disabled={saving || duplicating}
              >
                Delete
              </button>
            </>
          ) : (
            <button
              type="button"
              className={styles.btnGhost}
              onClick={onDelete}
              disabled={saving || duplicating}
            >
              Discard
            </button>
          )}
        </div>
      </header>

      <div className={styles.editorBody}>
        {errorCount > 0 && (
          <p className={styles.errorSummary} role="alert">
            Fix the highlighted fields before saving.
          </p>
        )}

        <Group
          id="core"
          title="Core & identity"
          open={openGroups.core}
          onToggle={() => toggleGroup('core')}
          hasError={groupHasError('core')}
        >
          <TextField
            id="char-name"
            label="Name"
            required
            value={draft.name}
            onChange={(value) => patchTop({ name: value })}
            maxLength={BIBLE_LIMITS.name}
            error={fieldError('name')}
            placeholder="e.g. Maya"
            className={styles.span2}
          />
          <TextField
            id="char-id"
            label="ID"
            value={draftId}
            onChange={onChangeId}
            maxLength={CHARACTER_ID_MAX}
            error={idErrorShown}
            placeholder={entry.isNew ? 'auto from name' : undefined}
            className={styles.span2}
          />
          <TextField
            id="char-pronouns"
            label="Pronouns"
            value={draft.pronouns}
            onChange={(value) => patchTop({ pronouns: value })}
            maxLength={BIBLE_LIMITS.pronouns}
            error={fieldError('pronouns')}
            placeholder="she/her"
          />
          <FieldShell id="char-age" label="Age" error={fieldError('age')}>
            <input
              id="char-age"
              className={`${styles.input} ${fieldError('age') ? styles.invalid : ''}`}
              type="number"
              inputMode="numeric"
              min={AGE_RANGE.min}
              max={AGE_RANGE.max}
              step={1}
              value={draft.age === null ? '' : String(draft.age)}
              aria-invalid={fieldError('age') ? true : undefined}
              aria-describedby={fieldError('age') ? 'char-age-error' : undefined}
              onChange={(event) => {
                const raw = event.target.value.trim();
                const next = raw === '' ? null : Number(raw);
                patchTop({
                  age: next !== null && Number.isFinite(next) ? Math.trunc(next) : null,
                });
              }}
            />
          </FieldShell>
          <TextField
            id="char-birthday"
            label="Birthday"
            value={draft.birthday}
            onChange={(value) => patchTop({ birthday: value })}
            maxLength={BIBLE_LIMITS.birthday}
            error={fieldError('birthday')}
            placeholder="e.g. 14 March"
          />
          <div className={styles.field}>
            <ColorField
              id="char-accent"
              label="Accent color"
              value={normalizeHex(draft.accentColor) ?? DEFAULT_ACCENT_COLOR}
              onPreview={(hex) => patchTop({ accentColor: hex })}
            />
            {fieldError('accentColor') && (
              <p className={styles.fieldError} role="alert">
                {fieldError('accentColor')}
              </p>
            )}
          </div>
          <TextAreaField
            id="char-appearance"
            label="Appearance"
            required
            value={draft.appearance}
            onChange={(value) => patchTop({ appearance: value })}
            maxLength={BIBLE_LIMITS.appearance}
            error={fieldError('appearance')}
            rows={3}
            className={styles.span2}
          />
          <TextAreaField
            id="char-bio"
            label="Bio"
            required
            value={draft.bio}
            onChange={(value) => patchTop({ bio: value })}
            maxLength={BIBLE_LIMITS.bio}
            error={fieldError('bio')}
            rows={4}
            className={styles.span2}
          />
        </Group>

        <Group
          id="images"
          title="Images"
          open={openGroups.images}
          onToggle={() => toggleGroup('images')}
          badge={images.length > 0 ? String(images.length) : undefined}
        >
          <div className={`${styles.imagesPanel} ${styles.span2}`}>
            <div className={styles.moodGrid}>
              <div className={styles.imageTools}>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.imageGenWorkshopBtn}`}
                  onClick={() => setImageGenOpen(true)}
                >
                  Image gen workshop
                </button>
                <button
                  type="button"
                  className={`${styles.btnGhost} ${styles.imageGenWorkshopBtn}`}
                  onClick={() => setRenderHeightOpen(true)}
                >
                  Set height
                </button>
              </div>
              {MOOD_IDS.map((mood) => {
                const image = images.find((item) => item.kind === 'mood' && item.mood === mood);
                return (
                  <div key={mood} className={styles.moodCard} data-slot={`mood:${mood}`}>
                    <span className={styles.moodLabel}>{MOOD_LABELS[mood]}</span>
                    <div className={styles.moodPreview}>
                      {image ? (
                        image.pending ? (
                          <img src={image.pending.previewUrl} alt="" />
                        ) : image.existing && entry.id ? (
                          <CharacterImage
                            characterId={entry.id}
                            file={image.existing.file}
                            alt={`${MOOD_LABELS[mood]} sprite`}
                          />
                        ) : null
                      ) : (
                        <span className={styles.moodEmpty} aria-hidden="true">
                          —
                        </span>
                      )}
                    </div>
                    {image && (
                      <span
                        className={styles.moodFile}
                        title={image.pending ? image.pending.name : image.existing?.file}
                      >
                        {image.pending ? `${image.pending.name} · unsaved` : image.existing?.file}
                      </span>
                    )}
                    <div className={styles.moodActions}>
                      <label
                        className={styles.slotBtn}
                        title={`Choose the ${MOOD_LABELS[mood]} mood image`}
                      >
                        {image ? 'Replace' : 'Add'}
                        <input
                          type="file"
                          accept="image/*"
                          className={styles.fileInput}
                          aria-label={`${MOOD_LABELS[mood]} mood image`}
                          onChange={(event) => handleUpload(event, { kind: 'mood', mood })}
                        />
                      </label>
                      {image && (
                        <button
                          type="button"
                          className={styles.tinyBtnDanger}
                          onClick={() => onRemoveImage(image.key)}
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className={styles.homeCard} data-slot="home">
              <div className={styles.homeHead}>
                <span className={styles.moodLabel}>Home background</span>
                <div className={styles.moodActions}>
                  <label
                    className={styles.slotBtn}
                    title="Choose the background for this character’s home"
                  >
                    {homeImage ? 'Replace' : 'Add'}
                    <input
                      type="file"
                      accept="image/*"
                      className={styles.fileInput}
                      aria-label="Home background image"
                      onChange={(event) => handleUpload(event, { kind: 'home' })}
                    />
                  </label>
                  {homeImage && (
                    <button
                      type="button"
                      className={styles.tinyBtnDanger}
                      onClick={() => onRemoveImage(homeImage.key)}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <div className={styles.homePreview}>
                {homeImage ? (
                  homeImage.pending ? (
                    <img src={homeImage.pending.previewUrl} alt="" />
                  ) : homeImage.existing && entry.id ? (
                    <CharacterImage
                      characterId={entry.id}
                      file={homeImage.existing.file}
                      alt="Home background"
                    />
                  ) : null
                ) : (
                  <span className={styles.moodEmpty}>No home background yet.</span>
                )}
              </div>
              {homeImage && (
                <span
                  className={styles.moodFile}
                  title={homeImage.pending ? homeImage.pending.name : homeImage.existing?.file}
                >
                  {homeImage.pending
                    ? `${homeImage.pending.name} · unsaved`
                    : homeImage.existing?.file}
                </span>
              )}
            </div>
          </div>
        </Group>

        <Group
          id="background"
          title="Background"
          open={openGroups.background}
          onToggle={() => toggleGroup('background')}
          hasError={groupHasError('background')}
        >
          {BACKGROUND_FIELDS.map(({ key, label, reminder }) => (
            <TextAreaField
              key={key}
              id={`char-background-${key}`}
              label={label}
              placeholder={reminder}
              value={draft.background[key]}
              onChange={(value) => patchBackground(key, value)}
              maxLength={BIBLE_LIMITS.long}
              error={fieldError(`background.${key}`)}
            />
          ))}
        </Group>

        <Group
          id="personality"
          title="Personality"
          open={openGroups.personality}
          onToggle={() => toggleGroup('personality')}
          hasError={groupHasError('personality')}
        >
          {PERSONALITY_FIELDS.map(({ key, label, reminder }) => (
            <TextAreaField
              key={key}
              id={`char-personality-${key}`}
              label={label}
              placeholder={reminder}
              value={draft.personality[key]}
              onChange={(value) => patchPersonality(key, value)}
              maxLength={BIBLE_LIMITS.long}
              error={fieldError(`personality.${key}`)}
            />
          ))}
        </Group>

        <Group
          id="demeanor"
          title="Demeanor by company"
          open={openGroups.demeanor}
          onToggle={() => toggleGroup('demeanor')}
          hasError={groupHasError('demeanor')}
        >
          {DEMEANOR_FIELDS.map(({ key, label, reminder }) => (
            <TextAreaField
              key={key}
              id={`char-demeanor-${key}`}
              label={label}
              placeholder={reminder}
              value={draft.demeanorByCompany[key]}
              onChange={(value) => patchDemeanor(key, value)}
              maxLength={BIBLE_LIMITS.demeanor}
              error={fieldError(`demeanorByCompany.${key}`)}
            />
          ))}
        </Group>

        <Group
          id="romance"
          title="Romance & boundaries"
          open={openGroups.romance}
          onToggle={() => toggleGroup('romance')}
          hasError={groupHasError('romance')}
        >
          {ROMANCE_FIELDS.map(({ key, label, reminder }) => (
            <TextAreaField
              key={key}
              id={`char-romance-${key}`}
              label={label}
              placeholder={reminder}
              value={draft.romance[key]}
              onChange={(value) => patchRomance(key, value)}
              maxLength={BIBLE_LIMITS.long}
              error={fieldError(`romance.${key}`)}
            />
          ))}
        </Group>

        <Group
          id="stats"
          title="Attraction & stat preference"
          open={openGroups.stats}
          onToggle={() => toggleGroup('stats')}
          hasError={groupHasError('stats')}
        >
          <div className={`${styles.field} ${styles.span2}`}>
            <span id="char-stats-label" className={styles.fieldLabel}>
              Preferred stat
              <span className={styles.req} aria-hidden="true">
                {' '}
                *
              </span>
            </span>
            <div className={styles.statRow} role="group" aria-labelledby="char-stats-label">
              {STAT_IDS.map((id) => {
                const on = draft.statPreference === id;
                return (
                  <button
                    key={id}
                    type="button"
                    className={`${styles.statChip} ${on ? styles.statChipOn : ''}`}
                    aria-pressed={on}
                    onClick={() => chooseStat(id)}
                  >
                    {STAT_LABELS[id]}
                  </button>
                );
              })}
            </div>
            {fieldError('statPreference') && (
              <p className={styles.fieldError} role="alert">
                {fieldError('statPreference')}
              </p>
            )}
          </div>
        </Group>
      </div>
      {imageGenOpen && (
        <ImageGenWorkshopModal
          bible={draft}
          characterId={entry.draftId.trim() || entry.id || slugifyCharacterId(draft.name, [])}
          onClose={() => setImageGenOpen(false)}
        />
      )}
      {renderHeightOpen && (
        <RenderHeightModal
          entry={entry}
          value={entry.renderHeight}
          onChange={onChangeRenderHeight}
          onClose={() => setRenderHeightOpen(false)}
        />
      )}
    </div>
  );
}
