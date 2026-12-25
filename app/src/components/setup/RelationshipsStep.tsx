import type { CSSProperties, ReactNode } from 'react';
import { DEFAULT_ACCENT_COLOR, type CharacterRecord } from '@/characters/bible';
import { formatAffinity } from '@/lib/format';
import { normalizeHex, withAlpha } from '@/ui/theme';
import {
  RELATIONSHIP_DENSITY_MAX,
  RELATIONSHIP_DENSITY_MIN,
  candidateRelationshipPairs,
  relationshipDensityMeta,
  relationshipDensityTargetRange,
  type RelationshipPrefillProgress,
} from '@/wizard/relationshipPrefill';
import {
  METER_MAX,
  METER_MIN,
  PROTAGONIST_RELATIONSHIP_ID,
  RELATIONSHIP_DETAILS_MAX,
  RELATIONSHIP_STATUSES,
  RELATIONSHIP_SUMMARY_MAX,
  defaultUnknownRelationshipText,
  meterFor,
  protagonistRelationshipTargetName,
  relationshipFor,
  type MeterDraft,
  type RelationshipSetting,
  type RelationshipStatus,
  type SetupDraft,
} from '@/wizard/setup';
import { CastListSidebar, CollapsibleCastGroup, characterName } from './SetupWizardHelpers';
import styles from './SetupWizard.module.css';

interface RelationshipsStepProps {
  draft: SetupDraft;
  selectedCharacters: readonly CharacterRecord[];
  selectedCast: CharacterRecord | null;
  prefill: RelationshipPrefillProgress | null;
  prefillRunning: boolean;
  relationshipDensity: number;
  setRelationshipDensity: (value: number) => void;
  meterError?: string;
  relationshipErrors: Record<string, string | undefined>;
  setSelectedCastId: (id: string) => void;
  setMeter: (id: string, patch: Partial<MeterDraft>) => void;
  stepMeter: (id: string, field: 'affinity' | 'attraction', delta: number) => void;
  setRelationship: (fromId: string, toId: string, patch: Partial<RelationshipSetting>) => void;
  cancelPrefill: () => void;
}

export function RelationshipsStep({
  draft,
  selectedCharacters,
  selectedCast,
  prefill,
  prefillRunning,
  relationshipDensity,
  setRelationshipDensity,
  meterError,
  relationshipErrors,
  setSelectedCastId,
  setMeter,
  stepMeter,
  setRelationship,
  cancelPrefill,
}: RelationshipsStepProps) {
  const renderDirection = (
    fromId: string,
    toId: string,
    fromName: string,
    toName: string,
  ): ReactNode => {
    const setting = relationshipFor(draft, fromId, toId);
    const key = `${fromId}>${toId}`;
    const error = relationshipErrors[key];
    const statusId = `rel-${fromId}-${toId}-status`;
    const summaryId = `rel-${fromId}-${toId}-summary`;
    const detailsId = `rel-${fromId}-${toId}-details`;
    const unknownDefault = defaultUnknownRelationshipText(fromName, toName);
    const isUnknown = setting.status === 'Unknown';
    const summaryValue = isUnknown ? unknownDefault : setting.summary;
    const detailsValue = isUnknown ? unknownDefault : setting.details;
    return (
      <div key={key} className={styles.directionRow}>
        <div className={styles.field}>
          <label htmlFor={statusId} className={styles.fieldLabel}>
            How {fromName} sees {toName}
          </label>
          <select
            id={statusId}
            className={styles.select}
            value={setting.status}
            disabled={prefillRunning}
            onChange={(event) => {
              const nextStatus = event.target.value as RelationshipStatus;
              if (nextStatus === 'Unknown' || isUnknown) {
                setRelationship(fromId, toId, {
                  status: nextStatus,
                  summary: '',
                  details: '',
                });
              } else {
                setRelationship(fromId, toId, { status: nextStatus });
              }
            }}
          >
            {RELATIONSHIP_STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>
        <div className={`${styles.field} ${styles.directionSummary}`}>
          <label htmlFor={summaryId} className={styles.fieldLabel}>
            What {fromName} thinks of {toName}
          </label>
          <input
            id={summaryId}
            className={`${styles.input} ${error ? styles.invalid : ''}`}
            type="text"
            value={summaryValue}
            maxLength={RELATIONSHIP_SUMMARY_MAX}
            placeholder="One sentence (optional)"
            disabled={prefillRunning || isUnknown}
            autoComplete="off"
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            onChange={(event) => setRelationship(fromId, toId, { summary: event.target.value })}
          />
        </div>
        <div className={`${styles.field} ${styles.directionDetails}`}>
          <label htmlFor={detailsId} className={styles.fieldLabel}>
            Details of how {fromName} sees {toName}
          </label>
          <textarea
            id={detailsId}
            className={`${styles.textarea} ${error ? styles.invalid : ''}`}
            value={detailsValue}
            maxLength={RELATIONSHIP_DETAILS_MAX}
            placeholder="Longer summary of this relationship (optional)"
            disabled={prefillRunning || isUnknown}
            rows={2}
            spellCheck={false}
            aria-invalid={error ? true : undefined}
            onChange={(event) => setRelationship(fromId, toId, { details: event.target.value })}
          />
          {error && (
            <p className={styles.fieldError} role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    );
  };

  const castName = selectedCast ? characterName(selectedCast) : '';
  const castAccent =
    (selectedCast ? normalizeHex(selectedCast.bible.accentColor) : null) ?? DEFAULT_ACCENT_COLOR;
  const castInitial = (castName[0] ?? '?').toUpperCase();
  const meter = selectedCast ? meterFor(draft, selectedCast.id) : null;
  const otherCastTargets = selectedCast
    ? selectedCharacters.filter((record) => record.id !== selectedCast.id)
    : [];
  const protagonistName = protagonistRelationshipTargetName(draft);
  const protagonistAccent = normalizeHex(draft.protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR;
  const protagonistInitial = (protagonistName[0] ?? '?').toUpperCase();
  const totalPairs = candidateRelationshipPairs(selectedCharacters.map((c) => c.id)).length;
  const densityMeta = relationshipDensityMeta(relationshipDensity);
  const densityTarget = relationshipDensityTargetRange(totalPairs, relationshipDensity);

  return (
    <>
      {prefill && (
        <div className={styles.prefillProgress} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          <span>
            {prefill.phase === 'deciding'
              ? 'Deciding relationships…'
              : `Summarizing pair ${prefill.index} of ${prefill.total}…`}
          </span>
          <button
            type="button"
            className={styles.btnGhostDanger}
            onClick={cancelPrefill}
            aria-label="Cancel relationship prefill"
          >
            Cancel
          </button>
        </div>
      )}
      {selectedCharacters.length === 0 ? (
        <p className={styles.emptyNote}>
          Select at least one character in the Characters step first.
        </p>
      ) : (
        <div className={`${styles.castStep} ${styles.bentoCard}`}>
          <div className={styles.bentoKickerRow} aria-hidden="true">
            <span className={styles.bentoKicker}>01 // BONDS &amp; STARTING METERS</span>
            <span className={styles.bentoLine} />
          </div>
          {totalPairs > 0 && (
            <div className={styles.field} style={{ marginBottom: 14 }}>
              <div className={styles.fieldHead}>
                <label htmlFor="rel-density-slider" className={styles.fieldLabel}>
                  AI interconnectedness
                </label>
                <span className={styles.countdown}>
                  {densityMeta.label} · ~{densityTarget.min}–{densityTarget.max} of {totalPairs}{' '}
                  pair{totalPairs === 1 ? '' : 's'}
                </span>
              </div>
              <input
                id="rel-density-slider"
                type="range"
                min={RELATIONSHIP_DENSITY_MIN}
                max={RELATIONSHIP_DENSITY_MAX}
                step={1}
                value={relationshipDensity}
                disabled={prefillRunning}
                onChange={(event) => setRelationshipDensity(Number(event.target.value))}
                aria-valuetext={`${densityMeta.label}: roughly ${densityTarget.min} to ${densityTarget.max} of ${totalPairs} pairs`}
              />
              <span className={styles.hint}>{densityMeta.description}</span>
            </div>
          )}
          <div className={styles.castLayout}>
            <aside className={styles.castListPane} aria-label="Relationships cast list">
              <CastListSidebar
                characters={selectedCharacters}
                selectedId={selectedCast?.id ?? null}
                onSelect={setSelectedCastId}
                paneLabel="Relationships cast list"
                listLabel="Cast for relationships"
                itemLabel={(name) => `Select ${name}`}
              />
            </aside>

            <section className={styles.castDetail} aria-label="Relationship settings">
              {selectedCast && meter ? (
                <div
                  key={selectedCast.id}
                  className={styles.detailAnimate}
                  style={{ '--item-accent': castAccent } as CSSProperties}
                >
                  <div className={`${styles.castDetailHead} ${styles.spotlightHead}`}>
                    <div className={styles.castDetailIdentity}>
                      <span
                        className={styles.avatar}
                        style={{
                          color: castAccent,
                          borderColor: withAlpha(castAccent, 0.65),
                          background: withAlpha(castAccent, 0.16),
                        }}
                        aria-hidden="true"
                      >
                        {castInitial}
                      </span>
                      <div className={styles.spotlightTitleWrap}>
                        <h3 className={styles.castDetailName}>{castName}</h3>
                        <div className={styles.spotlightChipRow} aria-hidden="true">
                          <span
                            className={`${styles.spotlightChip} ${
                              meter.affinity > 0
                                ? styles.chipPos
                                : meter.affinity < 0
                                  ? styles.chipNeg
                                  : ''
                            }`}
                          >
                            AFFINITY {formatAffinity(meter.affinity)}
                          </span>
                          <span
                            className={`${styles.spotlightChip} ${
                              meter.attraction > 0
                                ? styles.chipPos
                                : meter.attraction < 0
                                  ? styles.chipNeg
                                  : ''
                            }`}
                          >
                            ATTRACTION {formatAffinity(meter.attraction)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className={styles.castForm}>
                    <div className={styles.bentoSubCard}>
                      <div className={styles.castGroup}>
                        <div className={styles.castGroupHeading}>
                          <span
                            className={styles.avatarSmall}
                            style={{
                              color: protagonistAccent,
                              borderColor: withAlpha(protagonistAccent, 0.45),
                              background: withAlpha(protagonistAccent, 0.14),
                            }}
                            aria-hidden="true"
                          >
                            {protagonistInitial}
                          </span>
                          <h4 className={styles.castGroupTitle}>{protagonistName}</h4>
                        </div>
                        <div
                          className={`${styles.castGroupBody} ${styles.directionStack}`}
                          role="group"
                          aria-label={`${castName} and ${protagonistName}`}
                        >
                          {renderDirection(
                            selectedCast.id,
                            PROTAGONIST_RELATIONSHIP_ID,
                            castName,
                            protagonistName,
                          )}
                        </div>
                      </div>
                      <div className={`${styles.castGroup} ${styles.startingMeters}`}>
                        {(['affinity', 'attraction'] as const).map((field) => {
                          const label = field === 'affinity' ? 'Affinity' : 'Attraction';
                          const value = meter[field];
                          const toneClass =
                            value > 0 ? styles.meterPos : value < 0 ? styles.meterNeg : '';
                          return (
                            <div key={field} className={styles.meterRow}>
                              <label
                                htmlFor={`meter-${selectedCast.id}-${field}`}
                                className={styles.meterLabel}
                              >
                                {label}
                              </label>
                              <input
                                id={`meter-${selectedCast.id}-${field}`}
                                className={styles.range}
                                type="range"
                                min={-100}
                                max={100}
                                step={1}
                                value={value}
                                aria-label={`${label} for ${castName}`}
                                onChange={(event) =>
                                  setMeter(selectedCast.id, {
                                    [field]: Math.round(Number(event.target.value)),
                                  })
                                }
                              />
                              <span className={`${styles.meterValue} ${toneClass}`}>
                                {formatAffinity(value)}
                              </span>
                              <div
                                className={styles.meterPresets}
                                role="group"
                                aria-label={`${label} quick adjustments for ${castName}`}
                              >
                                {([-10, 10] as const).map((delta) => (
                                  <button
                                    key={delta}
                                    type="button"
                                    className={styles.tinyBtn}
                                    aria-label={`${
                                      delta > 0 ? 'Add 10 to' : 'Subtract 10 from'
                                    } ${label} for ${castName}`}
                                    disabled={delta < 0 ? value <= METER_MIN : value >= METER_MAX}
                                    onClick={() => stepMeter(selectedCast.id, field, delta)}
                                  >
                                    {delta > 0 ? `+${delta}` : `${delta}`}
                                  </button>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                        {meterError && (
                          <p className={styles.fieldError} role="alert">
                            {meterError}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className={`${styles.castGroup} ${styles.bentoSubCard}`}>
                      <h4 className={styles.castGroupTitle}>Relationships</h4>
                      {otherCastTargets.length === 0 ? (
                        <p className={styles.hint}>
                          Add at least two selected characters to set relationships between them.
                        </p>
                      ) : (
                        <div className={styles.relationshipSections}>
                          {otherCastTargets.map((other) => {
                            const otherName = characterName(other);
                            const otherAccent =
                              normalizeHex(other.bible.accentColor) ?? DEFAULT_ACCENT_COLOR;
                            const otherInitial = (otherName[0] ?? '?').toUpperCase();
                            const forwardStatus = relationshipFor(
                              draft,
                              selectedCast.id,
                              other.id,
                            ).status;
                            const reverseStatus = relationshipFor(
                              draft,
                              other.id,
                              selectedCast.id,
                            ).status;
                            const statusNotes: {
                              key: string;
                              status: RelationshipStatus;
                              label: string;
                            }[] = [];
                            if (forwardStatus !== 'Unknown') {
                              statusNotes.push({
                                key: 'forward',
                                status: forwardStatus,
                                label: `${castName} sees ${otherName}`,
                              });
                            }
                            if (reverseStatus !== 'Unknown' && reverseStatus !== forwardStatus) {
                              statusNotes.push({
                                key: 'reverse',
                                status: reverseStatus,
                                label: `${otherName} sees ${castName}`,
                              });
                            }
                            const statusNote =
                              statusNotes.length > 0 ? (
                                <>
                                  {statusNotes.map((item, index) => (
                                    <span key={item.key} title={item.label}>
                                      {index > 0 ? ' · ' : ''}
                                      {item.status}
                                    </span>
                                  ))}
                                </>
                              ) : undefined;
                            return (
                              <CollapsibleCastGroup
                                key={`${selectedCast.id}:${other.id}`}
                                title={otherName}
                                groupLabel={`${castName} and ${otherName}`}
                                note={statusNote}
                                defaultOpen={false}
                                leading={
                                  <span
                                    className={styles.avatarSmall}
                                    style={{
                                      color: otherAccent,
                                      borderColor: withAlpha(otherAccent, 0.45),
                                      background: withAlpha(otherAccent, 0.14),
                                    }}
                                    aria-hidden="true"
                                  >
                                    {otherInitial}
                                  </span>
                                }
                              >
                                {renderDirection(selectedCast.id, other.id, castName, otherName)}
                                {renderDirection(other.id, selectedCast.id, otherName, castName)}
                              </CollapsibleCastGroup>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <p className={styles.emptyNote}>
                  Select a character to view their relationship settings.
                </p>
              )}
            </section>
          </div>
        </div>
      )}
    </>
  );
}
