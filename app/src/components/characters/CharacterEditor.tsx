import { useEffect, useState, type CSSProperties, type ChangeEvent, type ReactNode } from 'react';
import { ColorField } from '@/components/settings/ColorField';
import {
  AGE_RANGE,
  BIBLE_LIMITS,
  CHARACTER_ID_MAX,
  CORE_ROLEPLAY_FIELDS,
  DEFAULT_ACCENT_COLOR,
  DEFAULT_OUTFIT_ID,
  OUTFIT_NAME_MAX,
  MOOD_IDS,
  MOOD_LABELS,
  STAT_IDS,
  STAT_LABELS,
  VOICE_RELATIONSHIP_FIELDS,
  characterOutfits,
  imageOutfitId,
  renderHeightTransform,
  resolveOutfitId,
  type CharacterBible,
  type CharacterErrors,
  type CharacterOutfit,
  type CharacterRenderHeight,
  type MoodId,
  type StatId,
  type VoiceRelationshipKey,
} from '@/characters/bible';
import { contrastRatio, normalizeHex } from '@/ui/theme';
import { Modal } from '@/components/ui/Modal';
import { useUI } from '@/store/uiStore';
import { CharacterImage } from './CharacterImages';
import { ComfyGeneratePanel } from './ComfyGeneratePanel';
import { RenderHeightModal } from './RenderHeightModal';
import type { EditorEntry, ImageSlot, SpriteGenerationJob, SpriteGenerationRequest } from './types';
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
  onChangeAppearanceTags: (value: string) => void;
  onChangeSpriteSeed: (seed: number | null) => void;
  onChangeSpritePoseId: (poseId: string | null) => void;
  /** Add (or replace) the image for one slot: an outfit mood sprite or the home background. */
  onAddImages: (files: File[], slot: ImageSlot) => void;
  onRemoveImage: (imageKey: string) => void;
  onAddOutfit: () => string | null;
  onRenameOutfit: (outfitId: string, name: string) => void;
  onRemoveOutfit: (outfitId: string) => void;
  onChangeOutfitDescription: (outfitId: string, value: string) => void;
  onChangeOutfitTags: (outfitId: string, value: string) => void;
  spriteJobs: SpriteGenerationJob[];
  onStartSpriteGeneration: (request: SpriteGenerationRequest) => void;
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

type GroupId = 'core' | 'roleplay' | 'voiceByRelationship';

const DECK_TABS: readonly { id: GroupId; index: string; title: string }[] = [
  { id: 'core', index: '01', title: 'Core & identity' },
  { id: 'roleplay', index: '02', title: 'Personality, Voice & Intimacy' },
  { id: 'voiceByRelationship', index: '03', title: 'Voice by relationship' },
];

const MOOD_SHORT: Record<MoodId, string> = {
  neutral: 'NEU',
  warm: 'HAP',
  guarded: 'GRD',
  sad: 'SAD',
  angry: 'ANG',
  surprised: 'SUR',
  aroused: 'ARO',
};

const INITIAL_OPEN: Record<GroupId, boolean> = {
  core: true,
  roleplay: false,
  voiceByRelationship: false,
};

function errorGroups(errors: CharacterErrors): GroupId[] {
  const groups = new Set<GroupId>();
  for (const key of Object.keys(errors)) {
    if (key === 'personality' || key === 'voice' || key === 'romance' || key === 'sexuality') {
      groups.add('roleplay');
    } else if (key.startsWith('voiceByRelationship.')) {
      groups.add('voiceByRelationship');
    } else {
      groups.add('core');
    }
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
  rows = 3,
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

/**
 * Kinetic JRPG Character Showcase & Dossier Studio:
 * Left stage renders the standing full-body sprite with live mood switching,
 * home backdrop wash, oversized slanted nameplate and command strip; right
 * floating deck switches cleanly between spacious modular bento views.
 */
export function CharacterEditor({
  entry,
  errors,
  showErrors,
  dirty,
  saving,
  duplicating,
  onChangeBible,
  onChangeAppearanceTags,
  onChangeSpriteSeed,
  onChangeSpritePoseId,
  onAddImages,
  onRemoveImage,
  onAddOutfit,
  onRenameOutfit,
  onRemoveOutfit,
  onChangeOutfitDescription,
  onChangeOutfitTags,
  spriteJobs,
  onStartSpriteGeneration,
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
  const outfits: CharacterOutfit[] =
    entry.outfits && entry.outfits.length > 0
      ? entry.outfits
      : characterOutfits(entry.saved ?? undefined);
  const [selectedOutfitId, setSelectedOutfitId] = useState<string>(() =>
    resolveOutfitId(outfits, undefined),
  );
  const activeOutfitId = resolveOutfitId(outfits, selectedOutfitId);
  const activeOutfit = outfits.find((outfit) => outfit.id === activeOutfitId) ?? outfits[0]!;
  const [openGroups, setOpenGroups] = useState<Record<GroupId, boolean>>(INITIAL_OPEN);
  const [previewMood, setPreviewMood] = useState<MoodId>('neutral');
  const [renderHeightOpen, setRenderHeightOpen] = useState(false);
  const [spriteStudioOpen, setSpriteStudioOpen] = useState(false);
  const [spriteStudioTab, setSpriteStudioTab] = useState<'sprites' | 'generate'>('sprites');
  const openSettings = useUI((state) => state.openSettings);

  const errorList = showErrors ? Object.keys(errors) : [];
  const idErrorShown = showErrors ? idError : undefined;
  const errorCount = errorList.length + (idErrorShown ? 1 : 0);

  // Auto-open any section holding a validation error so every missing field is visible at once.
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

  const selectDeckTab = (id: GroupId) => {
    setOpenGroups({
      core: id === 'core',
      roleplay: id === 'roleplay',
      voiceByRelationship: id === 'voiceByRelationship',
    });
  };

  const fieldError = (path: string): string | undefined => (showErrors ? errors[path] : undefined);
  const groupHasError = (id: GroupId): boolean =>
    showErrors && (errorGroups(errors).includes(id) || (id === 'core' && Boolean(idError)));

  const patchTop = (
    patch: Partial<
      Pick<
        CharacterBible,
        | 'name'
        | 'age'
        | 'birthday'
        | 'pronouns'
        | 'accentColor'
        | 'appearance'
        | 'bio'
        | 'personality'
        | 'voice'
        | 'romance'
        | 'sexuality'
      >
    >,
  ) => onChangeBible((previous) => ({ ...previous, ...patch }));

  const patchVoiceByRelationship = (key: VoiceRelationshipKey, value: string) =>
    onChangeBible((previous) => ({
      ...previous,
      voiceByRelationship: { ...previous.voiceByRelationship, [key]: value },
    }));

  /** A character has exactly one preferred stat: choosing another moves the selection. */
  const chooseStat = (id: StatId) =>
    onChangeBible((previous) => ({ ...previous, statPreference: id }));

  const handleUpload = (event: ChangeEvent<HTMLInputElement>, slot: ImageSlot) => {
    const input = event.currentTarget;
    const files = input.files ? Array.from(input.files) : [];
    if (files.length > 0) {
      onAddImages(files, slot);
      if (slot.kind === 'mood') setPreviewMood(slot.mood);
    }
    try {
      input.value = '';
    } catch {
      /* some browsers disallow programmatic reset — harmless */
    }
  };

  const handleAddOutfit = () => {
    const id = onAddOutfit();
    if (id) setSelectedOutfitId(id);
  };

  const openSpriteStudio = (tab: 'sprites' | 'generate' = 'sprites') => {
    setSpriteStudioTab(tab);
    setSpriteStudioOpen(true);
  };

  const homeImage = images.find((image) => image.kind === 'home');
  const moodImages = images.filter(
    (image) => image.kind === 'mood' && imageOutfitId(image, outfits) === activeOutfitId,
  );
  const moodCount = moodImages.length;
  const fallbackMoodImages = images.filter((image) => image.kind === 'mood');
  const stageSprite =
    moodImages.find((image) => image.mood === previewMood) ??
    moodImages.find((image) => image.mood === 'neutral') ??
    moodImages[0] ??
    fallbackMoodImages.find((image) => image.mood === previewMood) ??
    fallbackMoodImages.find((image) => image.mood === 'neutral') ??
    fallbackMoodImages[0] ??
    null;

  const charAccent = normalizeHex(draft.accentColor) ?? DEFAULT_ACCENT_COLOR;
  const charOnAccent =
    contrastRatio(charAccent, '#07111e') >= contrastRatio(charAccent, '#ffffff')
      ? '#07111e'
      : '#ffffff';
  const displayTitle = draft.name.trim() || 'New character';
  const dossierCode = draftId.trim() || (entry.isNew ? 'NEW_DRAFT' : (entry.id ?? 'DOSSIER'));
  const monogram = (draft.name.trim()[0] ?? '?').toUpperCase();
  const activeMoodLabel = MOOD_LABELS[stageSprite?.mood ?? previewMood];

  return (
    <div
      className={styles.studio}
      style={
        {
          '--char-accent': charAccent,
          '--char-on-accent': charOnAccent,
        } as CSSProperties
      }
    >
      {/* Full-bleed atmospheric backdrop behind stage & floating deck */}
      <div className={styles.studioBackdrop} aria-hidden="true">
        {homeImage &&
          (homeImage.pending ? (
            <img className={styles.studioBgImg} src={homeImage.pending.previewUrl} alt="" />
          ) : homeImage.existing && entry.id ? (
            <CharacterImage
              characterId={entry.id}
              file={homeImage.existing.file}
              className={styles.studioBgImg}
            />
          ) : null)}
        <div className={styles.studioBeam} />
        <div className={styles.studioSlashAccent} />
        <div className={styles.studioWatermark}>{displayTitle}</div>
      </div>

      {/* LEFT COLUMN: Standing Full-Body Character Showcase Stage */}
      <div className={styles.characterStage}>
        {/* Floating vertical expression preview switcher */}
        <div className={styles.stageMoods} aria-hidden="true">
          <span className={styles.stageMoodTitle}>MOOD</span>
          {MOOD_IDS.map((mood) => {
            const hasArt = moodImages.some((item) => item.mood === mood);
            const active = (stageSprite?.mood ?? previewMood) === mood;
            return (
              <button
                key={mood}
                type="button"
                tabIndex={-1}
                className={`${styles.stageMoodBtn} ${active ? styles.stageMoodBtnOn : ''} ${
                  hasArt ? styles.stageMoodHasArt : ''
                }`}
                title={`Preview ${MOOD_LABELS[mood]}`}
                onClick={() => setPreviewMood(mood)}
              >
                <span className={styles.unskew}>
                  <span className={styles.stageMoodDot} />
                  {MOOD_SHORT[mood]}
                </span>
              </button>
            );
          })}
        </div>

        {/* Giant full-body standing character sprite */}
        <div className={styles.stageSpriteWrap} aria-hidden="true">
          {stageSprite ? (
            <div
              key={`${entry.key}-${stageSprite.key}`}
              className={styles.stageSpriteFigure}
              style={{ transform: renderHeightTransform(entry.renderHeight) }}
            >
              {stageSprite.pending ? (
                <img
                  className={styles.stageSpriteImg}
                  src={stageSprite.pending.previewUrl}
                  alt=""
                  draggable={false}
                />
              ) : stageSprite.existing && entry.id ? (
                <CharacterImage
                  characterId={entry.id}
                  file={stageSprite.existing.file}
                  className={styles.stageSpriteImg}
                />
              ) : null}
            </div>
          ) : (
            <div className={styles.stageEmptyCrest}>
              <div className={styles.crestDiamond}>
                <span>{monogram}</span>
              </div>
              <span className={styles.crestLabel}>NO SPRITE LOADED</span>
              <button
                type="button"
                tabIndex={-1}
                className={styles.crestJumpBtn}
                onClick={() => openSpriteStudio()}
              >
                <span>Open Sprite Studio →</span>
              </button>
            </div>
          )}
        </div>

        {/* Lower-left dramatic slanted nameplate + command bar floating OVER the sprite edge */}
        <div className={styles.stageOverlayCard}>
          <div className={styles.dossierKickerRow} aria-hidden="true">
            <span className={styles.dossierCode}>DOSSIER // {dossierCode}</span>
            <span
              className={`${styles.dossierStatus} ${
                dirty ? styles.dossierStatusDirty : styles.dossierStatusSynced
              }`}
            >
              <span>{entry.isNew ? 'NEW DRAFT' : dirty ? 'MODIFIED' : 'SYNCED'}</span>
            </span>
            {stageSprite && <span className={styles.moodTag}>EXPR // {activeMoodLabel}</span>}
          </div>

          <h2 className={styles.editorName}>{displayTitle}</h2>

          <div className={styles.dossierMeta} aria-hidden="true">
            {draft.pronouns.trim() && (
              <span className={styles.metaChip}>{draft.pronouns.trim()}</span>
            )}
            {draft.age !== null && <span className={styles.metaChip}>AGE {draft.age}</span>}
            {draft.birthday.trim() && (
              <span className={styles.metaChip}>BDAY {draft.birthday.trim()}</span>
            )}
            {draft.statPreference && (
              <span className={`${styles.metaChip} ${styles.metaChipAccent}`}>
                PREF // {STAT_LABELS[draft.statPreference]}
              </span>
            )}
            <span className={styles.metaChip}>
              SPRITES {moodCount}/{MOOD_IDS.length}
            </span>
          </div>

          <div className={styles.editorActions}>
            <button
              type="button"
              className={styles.btnPrimary}
              onClick={onSave}
              disabled={saving || duplicating || !dirty}
            >
              <span className={styles.unskew}>{saving ? 'Saving…' : 'Save character'}</span>
            </button>
            <button type="button" className={styles.btnGhost} onClick={() => openSpriteStudio()}>
              <span className={styles.unskew}>Sprite Studio</span>
            </button>
            <button
              type="button"
              className={styles.btnGhost}
              onClick={onDuplicate}
              disabled={saving || duplicating}
              title="Duplicate this character with its images as a new draft"
            >
              <span className={styles.unskew}>{duplicating ? 'Duplicating…' : 'Duplicate'}</span>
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
              <span className={styles.unskew}>Open folder</span>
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
              <span className={styles.unskew}>
                {exporting ? 'Exporting…' : 'Export character .zip'}
              </span>
            </button>
            {entry.saved ? (
              <>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={onRevert}
                  disabled={saving || duplicating || !dirty}
                >
                  <span className={styles.unskew}>Revert</span>
                </button>
                <button
                  type="button"
                  className={styles.btnGhostDanger}
                  onClick={onDelete}
                  disabled={saving || duplicating}
                >
                  <span className={styles.unskew}>Delete</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                className={styles.btnGhost}
                onClick={onDelete}
                disabled={saving || duplicating}
              >
                <span className={styles.unskew}>Discard</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* RIGHT COLUMN: Floating Tabbed Kinetic Bento Dossier Deck */}
      <div className={styles.dossierDeck}>
        <nav className={styles.deckTabs} aria-label="Character sections">
          {DECK_TABS.map((tab) => {
            const open = openGroups[tab.id];
            const hasErr = groupHasError(tab.id);
            return (
              <button
                key={tab.id}
                type="button"
                className={`${styles.deckTab} ${open ? styles.deckTabActive : ''} ${
                  hasErr ? styles.deckTabError : ''
                }`}
                aria-expanded={open}
                aria-controls={`char-group-${tab.id}-body`}
                onClick={() => selectDeckTab(tab.id)}
              >
                <span className={styles.deckTabInner}>
                  <span className={styles.deckTabNum} aria-hidden="true">
                    {tab.index}
                  </span>
                  <span className={styles.deckTabLabel}>{tab.title}</span>
                  {hasErr && <span className={styles.groupErrorDot} aria-hidden="true" />}
                </span>
              </button>
            );
          })}
        </nav>

        <div className={styles.deckBody}>
          {errorCount > 0 && (
            <p className={styles.errorSummary} role="alert">
              Fix the highlighted fields before saving.
            </p>
          )}

          {/* 01: Core & identity */}
          <section id="char-group-core-body" className={styles.deckPanel} hidden={!openGroups.core}>
            <div className={styles.panelBanner} aria-hidden="true">
              <span className={styles.panelBannerCode}>01 // IDENTITY</span>
              <span className={styles.panelBannerLine} />
            </div>
            <div className={styles.bentoCore}>
              <div className={styles.bentoTile}>
                <TextField
                  id="char-name"
                  label="Name"
                  required
                  value={draft.name}
                  onChange={(value) => patchTop({ name: value })}
                  maxLength={BIBLE_LIMITS.name}
                  error={fieldError('name')}
                  placeholder="e.g. Maya"
                />
                <TextField
                  id="char-id"
                  label="ID"
                  value={draftId}
                  onChange={onChangeId}
                  maxLength={CHARACTER_ID_MAX}
                  error={idErrorShown}
                  placeholder={entry.isNew ? 'auto from name' : undefined}
                />
              </div>

              <div className={styles.bentoTile}>
                <div className={styles.vitalsRow}>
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
                </div>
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
              </div>

              <div className={`${styles.bentoTile} ${styles.bentoTall}`}>
                <TextAreaField
                  id="char-appearance"
                  label="Appearance"
                  required
                  value={draft.appearance}
                  onChange={(value) => patchTop({ appearance: value })}
                  maxLength={BIBLE_LIMITS.appearance}
                  error={fieldError('appearance')}
                  rows={5}
                />
              </div>

              <div className={`${styles.bentoTile} ${styles.bentoTall}`}>
                <TextAreaField
                  id="char-bio"
                  label="Bio"
                  required
                  value={draft.bio}
                  onChange={(value) => patchTop({ bio: value })}
                  maxLength={BIBLE_LIMITS.bio}
                  error={fieldError('bio')}
                  rows={5}
                />
              </div>
            </div>

            {/* Attraction & stat preference (merged into Core) */}
            <div className={styles.bentoStats}>
              <div className={styles.field}>
                <span id="char-stats-label" className={styles.fieldLabel}>
                  Preferred stat
                  <span className={styles.req} aria-hidden="true">
                    {' '}
                    *
                  </span>
                </span>
                <div className={styles.statGrid} role="group" aria-labelledby="char-stats-label">
                  {STAT_IDS.map((id, index) => {
                    const on = draft.statPreference === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        className={`${styles.statCard} ${on ? styles.statCardOn : ''}`}
                        aria-pressed={on}
                        onClick={() => chooseStat(id)}
                      >
                        <span className={styles.statCardInner}>
                          <span className={styles.statCardIndex} aria-hidden="true">
                            0{index + 1}
                          </span>
                          <span className={styles.statCardLabel}>{STAT_LABELS[id]}</span>
                        </span>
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
            </div>
          </section>

          {/* 02: Personality, Voice & Intimacy */}
          <section
            id="char-group-roleplay-body"
            className={styles.deckPanel}
            hidden={!openGroups.roleplay}
          >
            <div className={styles.panelBanner} aria-hidden="true">
              <span className={styles.panelBannerCode}>02 // ROLEPLAY MATRIX</span>
              <span className={styles.panelBannerLine} />
            </div>
            <div className={styles.bentoRoleplay}>
              {CORE_ROLEPLAY_FIELDS.map(({ key, label, reminder }) => (
                <div key={key} className={styles.bentoTile}>
                  <TextAreaField
                    id={`char-${key}`}
                    label={label}
                    placeholder={reminder}
                    value={draft[key]}
                    onChange={(value) => patchTop({ [key]: value })}
                    maxLength={BIBLE_LIMITS[key]}
                    error={fieldError(key)}
                    rows={5}
                  />
                </div>
              ))}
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
          </section>

          {/* 03: Voice by relationship */}
          <section
            id="char-group-voiceByRelationship-body"
            className={styles.deckPanel}
            hidden={!openGroups.voiceByRelationship}
          >
            <div className={styles.panelBanner} aria-hidden="true">
              <span className={styles.panelBannerCode}>03 // RELATIONSHIP SPECTRUM</span>
              <span className={styles.panelBannerLine} />
            </div>
            <div className={styles.bentoVoice}>
              {VOICE_RELATIONSHIP_FIELDS.map(({ key, label, reminder }, index) => (
                <div key={key} className={styles.voiceCard}>
                  <span className={styles.voiceTierNum} aria-hidden="true">
                    T{String(index + 1).padStart(2, '0')}
                  </span>
                  <TextAreaField
                    id={`char-voice-rel-${key}`}
                    label={label}
                    placeholder={reminder}
                    value={draft.voiceByRelationship[key]}
                    onChange={(value) => patchVoiceByRelationship(key, value)}
                    maxLength={BIBLE_LIMITS.voiceRelationship}
                    error={fieldError(`voiceByRelationship.${key}`)}
                    rows={3}
                  />
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>

      {spriteStudioOpen && (
        <Modal
          wide
          className={styles.spriteStudioDialog}
          labelledBy="sprite-studio-title"
          onClose={() => setSpriteStudioOpen(false)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="sprite-studio-title" className={styles.dialogTitle}>
                Sprite Studio
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => setSpriteStudioOpen(false)}
              >
                <span className={styles.unskew}>Close</span>
              </button>
            </div>
          }
        >
          <div
            className={styles.spriteStudioTabs}
            role="tablist"
            aria-label="Sprite Studio sections"
          >
            <button
              type="button"
              role="tab"
              aria-selected={spriteStudioTab === 'sprites'}
              className={`${styles.spriteStudioTab} ${
                spriteStudioTab === 'sprites' ? styles.spriteStudioTabActive : ''
              }`}
              onClick={() => setSpriteStudioTab('sprites')}
            >
              Sprites
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={spriteStudioTab === 'generate'}
              className={`${styles.spriteStudioTab} ${
                spriteStudioTab === 'generate' ? styles.spriteStudioTabActive : ''
              }`}
              onClick={() => setSpriteStudioTab('generate')}
            >
              Generate
            </button>
          </div>
          {spriteStudioTab === 'sprites' ? (
            <div className={styles.imagesPanel}>
              <div className={styles.outfitBar}>
                <div className={styles.outfitTabs} role="tablist" aria-label="Outfits">
                  {outfits.map((outfit) => {
                    const active = outfit.id === activeOutfitId;
                    return (
                      <button
                        key={outfit.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`${styles.outfitTab} ${active ? styles.outfitTabActive : ''}`}
                        onClick={() => setSelectedOutfitId(outfit.id)}
                      >
                        {outfit.name}
                      </button>
                    );
                  })}
                  <button type="button" className={styles.outfitAdd} onClick={handleAddOutfit}>
                    + Add outfit
                  </button>
                </div>
                <div className={styles.outfitEditor}>
                  <label htmlFor={`outfit-name-${entry.key}`} className={styles.outfitNameLabel}>
                    Outfit name
                  </label>
                  <input
                    id={`outfit-name-${entry.key}`}
                    className={styles.outfitNameInput}
                    type="text"
                    value={activeOutfit.name}
                    maxLength={OUTFIT_NAME_MAX}
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => onRenameOutfit(activeOutfitId, event.target.value)}
                  />
                  <button
                    type="button"
                    className={styles.tinyBtnDanger}
                    disabled={outfits.length <= 1}
                    title={
                      outfits.length <= 1
                        ? 'A character needs at least one outfit'
                        : `Remove ${activeOutfit.name} and its images`
                    }
                    onClick={() => onRemoveOutfit(activeOutfitId)}
                  >
                    Remove outfit
                  </button>
                </div>
              </div>
              <div className={styles.moodGrid}>
                <div className={styles.imageTools}>
                  <button
                    type="button"
                    className={`${styles.btnGhost} ${styles.imageGenWorkshopBtn}`}
                    onClick={() => {
                      setSpriteStudioOpen(false);
                      setRenderHeightOpen(true);
                    }}
                  >
                    <span className={styles.unskew}>Set height</span>
                  </button>
                </div>
                {MOOD_IDS.map((mood) => {
                  const image = images.find(
                    (item) =>
                      item.kind === 'mood' &&
                      item.mood === mood &&
                      imageOutfitId(item, outfits) === activeOutfitId,
                  );
                  const isPreviewed = previewMood === mood;
                  return (
                    <div
                      key={mood}
                      className={`${styles.moodCard} ${isPreviewed ? styles.moodCardActive : ''}`}
                      data-slot={
                        activeOutfitId === DEFAULT_OUTFIT_ID
                          ? `mood:${mood}`
                          : `mood:${activeOutfitId}:${mood}`
                      }
                      data-outfit={activeOutfitId}
                      onMouseEnter={() => {
                        if (image) setPreviewMood(mood);
                      }}
                    >
                      <span className={styles.moodLabel}>{MOOD_LABELS[mood]}</span>
                      <div
                        className={styles.moodPreview}
                        onClick={() => {
                          if (image) setPreviewMood(mood);
                        }}
                      >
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
                            onChange={(event) =>
                              handleUpload(event, { kind: 'mood', mood, outfitId: activeOutfitId })
                            }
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
            </div>
          ) : (
            <ComfyGeneratePanel
              bible={draft}
              characterId={entry.draftId.trim() || entry.id || 'character'}
              appearanceTags={entry.appearanceTags}
              onChangeAppearanceTags={onChangeAppearanceTags}
              spriteSeed={entry.spriteSeed}
              onChangeSpriteSeed={onChangeSpriteSeed}
              spritePoseId={entry.spritePoseId}
              onChangeSpritePoseId={onChangeSpritePoseId}
              outfits={outfits}
              activeOutfitId={activeOutfitId}
              onSelectOutfit={setSelectedOutfitId}
              onChangeOutfitDescription={onChangeOutfitDescription}
              onChangeOutfitTags={onChangeOutfitTags}
              spriteJobs={spriteJobs}
              onStartSpriteGeneration={onStartSpriteGeneration}
              onOpenSettings={() => {
                setSpriteStudioOpen(false);
                openSettings();
              }}
            />
          )}
        </Modal>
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
