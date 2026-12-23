import type { CSSProperties } from 'react';
import {
  AGE_RANGE,
  BIBLE_LIMITS,
  CORE_ROLEPLAY_FIELDS,
  DEFAULT_ACCENT_COLOR,
  STAT_IDS,
  STAT_LABELS,
  VOICE_RELATIONSHIP_FIELDS,
  cloneBible,
  type CharacterBible,
  type CharacterRecord,
} from '@/characters/bible';
import { ColorField } from '@/components/settings/ColorField';
import { normalizeHex, withAlpha } from '@/ui/theme';
import type { SetupDraft } from '@/wizard/setup';
import { CastListSidebar, CollapsibleCastGroup, characterName } from './SetupWizardHelpers';
import styles from './SetupWizard.module.css';

interface CharactersStepProps {
  draft: SetupDraft;
  characters: readonly CharacterRecord[];
  selectedCharacters: readonly CharacterRecord[];
  selectedCast: CharacterRecord | null;
  castError?: string;
  setSelectedCastId: (id: string) => void;
  removeCharacter: (id: string) => void;
  mutate: (updater: (previous: SetupDraft) => SetupDraft) => void;
}

export function CharactersStep({
  draft,
  characters,
  selectedCharacters,
  selectedCast,
  castError,
  setSelectedCastId,
  removeCharacter,
  mutate,
}: CharactersStepProps) {
  const libraryCastRecord = selectedCast
    ? (characters.find((record) => record.id === selectedCast.id) ?? null)
    : null;
  const runBible = selectedCast ? (draft.characters[selectedCast.id] ?? selectedCast.bible) : null;
  const castEdited =
    Boolean(selectedCast && libraryCastRecord && runBible) &&
    JSON.stringify(runBible) !== JSON.stringify(libraryCastRecord!.bible);

  const patchBible = (patch: Partial<CharacterBible>): void => {
    if (!selectedCast || !runBible) return;
    const id = selectedCast.id;
    mutate((previous) => ({
      ...previous,
      characters: {
        ...previous.characters,
        [id]: { ...(previous.characters[id] ?? cloneBible(runBible)), ...patch },
      },
    }));
  };

  const patchVoiceByRelationship = (key: string, value: string): void => {
    if (!selectedCast || !runBible) return;
    const id = selectedCast.id;
    mutate((previous) => {
      const current = cloneBible(previous.characters[id] ?? runBible);
      (current.voiceByRelationship as unknown as Record<string, string>)[key] = value;
      return { ...previous, characters: { ...previous.characters, [id]: current } };
    });
  };

  const resetSelectedCast = (): void => {
    if (!selectedCast || !libraryCastRecord) return;
    const id = selectedCast.id;
    mutate((previous) => ({
      ...previous,
      characters: { ...previous.characters, [id]: cloneBible(libraryCastRecord.bible) },
    }));
  };

  const runAccent = normalizeHex(runBible?.accentColor ?? '') ?? DEFAULT_ACCENT_COLOR;
  const runName = selectedCast ? characterName(selectedCast) : '';
  const runInitial = (runName[0] ?? '?').toUpperCase();
  const runMetaChips = runBible
    ? [
        runBible.age !== null ? `AGE ${runBible.age}` : null,
        runBible.pronouns.trim() ? runBible.pronouns.trim().toUpperCase() : null,
        runBible.birthday.trim() ? `BDAY ${runBible.birthday.trim().toUpperCase()}` : null,
      ].filter((value): value is string => Boolean(value))
    : [];

  return (
    <div className={`${styles.castStep} ${styles.bentoCard}`}>
      <div className={styles.bentoKickerRow} aria-hidden="true">
        <span className={styles.bentoKicker}>01 // RUN CAST ROSTER</span>
        <span className={styles.bentoLine} />
      </div>
      <div className={styles.castLayout}>
        <aside className={styles.castListPane} aria-label="Cast list">
          {selectedCharacters.length === 0 ? (
            <p className={styles.emptyNote}>
              {characters.length === 0
                ? 'No characters in the library yet. Add characters in the Characters screen before starting a run.'
                : 'No characters in the cast yet. Use + Add character to bring in someone from the library.'}
            </p>
          ) : (
            <CastListSidebar
              characters={selectedCharacters}
              selectedId={selectedCast?.id ?? null}
              onSelect={setSelectedCastId}
              paneLabel="Cast list"
              listLabel="Major cast"
              itemLabel={(name) => `Edit ${name} for this run`}
              isEdited={(record) => {
                const original = characters.find((item) => item.id === record.id);
                return original
                  ? JSON.stringify(record.bible) !== JSON.stringify(original.bible)
                  : false;
              }}
            />
          )}
        </aside>

        <section className={styles.castDetail} aria-label="Character details">
          {selectedCast && runBible ? (
            <div
              key={selectedCast.id}
              className={styles.detailAnimate}
              style={{ '--item-accent': runAccent } as CSSProperties}
            >
              <header className={`${styles.castDetailHead} ${styles.spotlightHead}`}>
                <div className={styles.castDetailIdentity}>
                  <span
                    className={styles.avatar}
                    style={{
                      color: runAccent,
                      borderColor: withAlpha(runAccent, 0.65),
                      background: withAlpha(runAccent, 0.16),
                    }}
                    aria-hidden="true"
                  >
                    {runInitial}
                  </span>
                  <div className={styles.spotlightTitleWrap}>
                    <h3 className={styles.castDetailName}>{runName}</h3>
                    {runMetaChips.length > 0 && (
                      <div className={styles.spotlightChipRow} aria-hidden="true">
                        {runMetaChips.map((chip) => (
                          <span key={chip} className={styles.spotlightChip}>
                            {chip}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                <div className={styles.castDetailActions}>
                  {castEdited && (
                    <button type="button" className={styles.linkBtn} onClick={resetSelectedCast}>
                      Reset to library
                    </button>
                  )}
                  <button
                    type="button"
                    className={styles.castRemoveBtn}
                    onClick={() => removeCharacter(selectedCast.id)}
                    aria-label={`Remove ${runName} from the cast`}
                  >
                    Remove from cast
                  </button>
                </div>
              </header>

              <div className={styles.castForm}>
                <div className={styles.formGrid}>
                  <div className={`${styles.field} ${styles.spanFull}`}>
                    <label htmlFor="run-char-name" className={styles.fieldLabel}>
                      Name
                    </label>
                    <input
                      id="run-char-name"
                      className={styles.input}
                      type="text"
                      value={runBible.name}
                      maxLength={BIBLE_LIMITS.name}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => patchBible({ name: event.target.value })}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="run-char-age" className={styles.fieldLabel}>
                      Age
                    </label>
                    <input
                      id="run-char-age"
                      className={styles.input}
                      type="number"
                      min={AGE_RANGE.min}
                      max={AGE_RANGE.max}
                      step={1}
                      value={runBible.age ?? ''}
                      onChange={(event) => {
                        const raw = event.target.value;
                        patchBible({ age: raw.trim() === '' ? null : Number(raw) });
                      }}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="run-char-pronouns" className={styles.fieldLabel}>
                      Pronouns
                    </label>
                    <input
                      id="run-char-pronouns"
                      className={styles.input}
                      type="text"
                      value={runBible.pronouns}
                      maxLength={BIBLE_LIMITS.pronouns}
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => patchBible({ pronouns: event.target.value })}
                    />
                  </div>
                  <div className={styles.field}>
                    <label htmlFor="run-char-birthday" className={styles.fieldLabel}>
                      Birthday
                    </label>
                    <input
                      id="run-char-birthday"
                      className={styles.input}
                      type="text"
                      value={runBible.birthday}
                      maxLength={BIBLE_LIMITS.birthday}
                      placeholder="e.g. 14 March"
                      autoComplete="off"
                      spellCheck={false}
                      onChange={(event) => patchBible({ birthday: event.target.value })}
                    />
                  </div>
                  <div className={styles.field}>
                    <ColorField
                      id="run-char-accent"
                      label="Accent color"
                      value={runAccent}
                      onPreview={(hex) => patchBible({ accentColor: hex })}
                    />
                  </div>
                  <div className={`${styles.field} ${styles.spanFull}`}>
                    <label htmlFor="run-char-appearance" className={styles.fieldLabel}>
                      Physical appearance
                    </label>
                    <textarea
                      id="run-char-appearance"
                      className={styles.textarea}
                      rows={3}
                      value={runBible.appearance}
                      maxLength={BIBLE_LIMITS.appearance}
                      spellCheck={false}
                      onChange={(event) => patchBible({ appearance: event.target.value })}
                    />
                  </div>
                  <div className={`${styles.field} ${styles.spanFull}`}>
                    <label htmlFor="run-char-bio" className={styles.fieldLabel}>
                      Bio
                    </label>
                    <textarea
                      id="run-char-bio"
                      className={styles.textarea}
                      rows={4}
                      value={runBible.bio}
                      maxLength={BIBLE_LIMITS.bio}
                      spellCheck={false}
                      onChange={(event) => patchBible({ bio: event.target.value })}
                    />
                  </div>
                </div>

                <CollapsibleCastGroup title="Personality, Voice &amp; Intimacy">
                  <div className={styles.formGrid}>
                    {CORE_ROLEPLAY_FIELDS.map(({ key, label, reminder }) => (
                      <div key={key} className={`${styles.field} ${styles.spanFull}`}>
                        <label htmlFor={`run-char-${key}`} className={styles.fieldLabel}>
                          {label}
                        </label>
                        <textarea
                          id={`run-char-${key}`}
                          className={styles.textarea}
                          rows={3}
                          placeholder={reminder}
                          value={runBible[key]}
                          maxLength={BIBLE_LIMITS[key]}
                          spellCheck={false}
                          onChange={(event) => patchBible({ [key]: event.target.value })}
                        />
                      </div>
                    ))}
                  </div>
                </CollapsibleCastGroup>

                <CollapsibleCastGroup title="Voice by relationship">
                  <div className={styles.formGrid}>
                    {VOICE_RELATIONSHIP_FIELDS.map(({ key, label, reminder }) => (
                      <div key={key} className={styles.field}>
                        <label htmlFor={`run-char-voice-rel-${key}`} className={styles.fieldLabel}>
                          {label}
                        </label>
                        <textarea
                          id={`run-char-voice-rel-${key}`}
                          className={styles.textarea}
                          rows={2}
                          placeholder={reminder}
                          value={runBible.voiceByRelationship[key]}
                          maxLength={BIBLE_LIMITS.voiceRelationship}
                          spellCheck={false}
                          onChange={(event) => patchVoiceByRelationship(key, event.target.value)}
                        />
                      </div>
                    ))}
                  </div>
                </CollapsibleCastGroup>

                <CollapsibleCastGroup title="Attraction &amp; stat preference">
                  <div className={styles.statChipRow} role="group" aria-label="Preferred stat">
                    {STAT_IDS.map((statId) => {
                      const on = runBible.statPreference === statId;
                      return (
                        <button
                          key={statId}
                          type="button"
                          className={`${styles.statChip} ${on ? styles.statChipOn : ''}`}
                          aria-pressed={on}
                          onClick={() => patchBible({ statPreference: statId })}
                        >
                          {STAT_LABELS[statId]}
                        </button>
                      );
                    })}
                  </div>
                </CollapsibleCastGroup>
              </div>
            </div>
          ) : (
            <p className={styles.emptyNote}>
              {characters.length === 0
                ? 'Add characters in the Characters screen first.'
                : 'No character selected.'}
            </p>
          )}
        </section>
      </div>
      {castError && (
        <p className={styles.fieldError} role="alert">
          {castError}
        </p>
      )}
    </div>
  );
}
