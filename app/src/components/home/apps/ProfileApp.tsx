import { useState, type ReactNode } from 'react';
import { DEFAULT_ACCENT_COLOR } from '@/characters/bible';
import { resolveCityTag, tagCityName } from '@/city/cityTag';
import { ColorField } from '@/components/settings/ColorField';
import { formatMoney } from '@/lib/format';
import { normalizeHex } from '@/ui/theme';
import { PROTAGONIST_LIMITS, skillLevelLabel, type SnapshotProtagonist } from '@/wizard/setup';
import { HubIcon } from '../HubIcon';
import { formatDayDate, initialsOf, rentDueDate } from '../hubFormat';
import styles from '../HomeScreen.module.css';
import { avatarStyle, qualityLabel, STAT_ROWS, type AppProps } from './appShared';

type ProfileFieldKey = 'name' | 'age' | 'pronouns' | 'color' | 'appearance' | 'bio';
type ProfileErrors = Partial<Record<ProfileFieldKey, string>>;

interface ProfileFormState {
  name: string;
  age: string;
  pronouns: string;
  accentColor: string;
  appearance: string;
  bio: string;
}

function profileFormFromProtagonist(
  protagonist: SnapshotProtagonist,
  cityName: string,
): ProfileFormState {
  return {
    name: resolveCityTag(protagonist.name, cityName),
    age: protagonist.age !== undefined ? String(protagonist.age) : '',
    pronouns: resolveCityTag(protagonist.pronouns, cityName),
    accentColor: normalizeHex(protagonist.accentColor) ?? DEFAULT_ACCENT_COLOR,
    appearance: resolveCityTag(protagonist.appearance, cityName),
    bio: resolveCityTag(protagonist.bio, cityName),
  };
}

function ProfileField({
  id,
  label,
  error,
  children,
}: {
  id?: string;
  label?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.profileField}>
      {label && <label htmlFor={id}>{label}</label>}
      {children}
      {error && (
        <p className={styles.profileFieldError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Protagonist sheet: clickable profile card + inline editor, stats, skills and money. */
export function ProfileApp({ save, cityName, onSave }: AppProps) {
  const snapshot = save.snapshot;
  const protagonist = snapshot.protagonist;
  const name = resolveCityTag(protagonist.name.trim() || 'unnamed', cityName);
  const pronouns = resolveCityTag(protagonist.pronouns.trim() || 'you', cityName);
  const rentDueShort = formatDayDate(rentDueDate(snapshot.startDate, save.clock.day));
  const metaLine = [protagonist.age !== undefined ? String(protagonist.age) : null, pronouns]
    .filter(Boolean)
    .join(' · ');
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ProfileFormState>(() =>
    profileFormFromProtagonist(protagonist, cityName),
  );
  const [errors, setErrors] = useState<ProfileErrors>({});
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const startEditing = (): void => {
    setForm(profileFormFromProtagonist(protagonist, cityName));
    setErrors({});
    setSaveError(null);
    setSavedNote(null);
    setEditing(true);
  };

  const cancelEditing = (): void => {
    if (saving) return;
    setEditing(false);
    setErrors({});
    setSaveError(null);
  };

  const patchForm = (patch: Partial<ProfileFormState>): void => {
    setForm((previous) => ({ ...previous, ...patch }));
    setSavedNote(null);
  };

  const saveProfile = async (): Promise<void> => {
    if (saving || !onSave) return;
    const nextErrors: ProfileErrors = {};
    const trimmedName = form.name.trim();
    if (trimmedName.length > PROTAGONIST_LIMITS.name) {
      nextErrors.name = `Name can be at most ${PROTAGONIST_LIMITS.name} characters.`;
    }
    let age: number | null = null;
    const rawAge = form.age.trim();
    if (rawAge !== '') {
      const parsedAge = Number(rawAge);
      if (
        !Number.isInteger(parsedAge) ||
        parsedAge < PROTAGONIST_LIMITS.ageMin ||
        parsedAge > PROTAGONIST_LIMITS.ageMax
      ) {
        nextErrors.age = `Age must be a whole number from ${PROTAGONIST_LIMITS.ageMin} to ${PROTAGONIST_LIMITS.ageMax}.`;
      } else {
        age = parsedAge;
      }
    }
    const trimmedPronouns = form.pronouns.trim();
    if (trimmedPronouns.length > PROTAGONIST_LIMITS.pronouns) {
      nextErrors.pronouns = `Pronouns can be at most ${PROTAGONIST_LIMITS.pronouns} characters.`;
    }
    const trimmedAppearance = form.appearance.trim();
    if (trimmedAppearance.length > PROTAGONIST_LIMITS.appearance) {
      nextErrors.appearance = `Appearance can be at most ${PROTAGONIST_LIMITS.appearance} characters.`;
    }
    const trimmedBio = form.bio.trim();
    if (trimmedBio.length > PROTAGONIST_LIMITS.bio) {
      nextErrors.bio = `Bio can be at most ${PROTAGONIST_LIMITS.bio} characters.`;
    }
    const accentColor = normalizeHex(form.accentColor);
    if (!accentColor) {
      nextErrors.color = 'Choose a valid accent color (like #e0a066).';
    }
    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      setSaveError(null);
      return;
    }
    const updatedProtagonist: SnapshotProtagonist = {
      ...protagonist,
      name: trimmedName || 'unnamed',
      pronouns: trimmedPronouns || 'you',
      bio: tagCityName(trimmedBio, cityName).slice(0, PROTAGONIST_LIMITS.bio),
      appearance: tagCityName(trimmedAppearance, cityName).slice(0, PROTAGONIST_LIMITS.appearance),
      accentColor: accentColor!,
    };
    delete updatedProtagonist.age;
    if (age !== null) updatedProtagonist.age = age;
    setSaving(true);
    setSaveError(null);
    try {
      await onSave({
        ...save,
        snapshot: { ...snapshot, protagonist: updatedProtagonist },
      });
      setEditing(false);
      setErrors({});
      setSavedNote('Profile saved.');
    } catch {
      setSaveError('Could not save profile. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const safeColor = normalizeHex(form.accentColor) ?? DEFAULT_ACCENT_COLOR;

  if (editing) {
    return (
      <div className={styles.appScreen}>
        <div className={styles.profileEditHead}>
          <button type="button" className={styles.ghost} disabled={saving} onClick={cancelEditing}>
            <span aria-hidden="true">←</span> Back
          </button>
          <h4>Edit Profile</h4>
        </div>
        <form
          className={`${styles.appCard} ${styles.appCardPad} ${styles.profileForm}`}
          aria-label="Edit profile"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            void saveProfile();
          }}
        >
          <ProfileField id="profile-name" label="Name" error={errors.name}>
            <input
              id="profile-name"
              className={styles.profileInput}
              type="text"
              value={form.name}
              maxLength={PROTAGONIST_LIMITS.name}
              placeholder="unnamed"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={errors.name ? true : undefined}
              onChange={(event) => patchForm({ name: event.target.value })}
            />
          </ProfileField>
          <div className={styles.profileRow}>
            <ProfileField id="profile-age" label="Age" error={errors.age}>
              <input
                id="profile-age"
                className={styles.profileInput}
                type="number"
                min={PROTAGONIST_LIMITS.ageMin}
                max={PROTAGONIST_LIMITS.ageMax}
                step={1}
                value={form.age}
                placeholder="optional"
                aria-invalid={errors.age ? true : undefined}
                onChange={(event) => patchForm({ age: event.target.value })}
              />
            </ProfileField>
            <ProfileField id="profile-pronouns" label="Pronouns" error={errors.pronouns}>
              <input
                id="profile-pronouns"
                className={styles.profileInput}
                type="text"
                value={form.pronouns}
                maxLength={PROTAGONIST_LIMITS.pronouns}
                placeholder="you"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={errors.pronouns ? true : undefined}
                onChange={(event) => patchForm({ pronouns: event.target.value })}
              />
            </ProfileField>
          </div>
          <ProfileField error={errors.color}>
            <ColorField
              id="profile-color"
              label="Color"
              hint="Used for the protagonist’s “You” speaker label."
              value={safeColor}
              onPreview={(hex) => patchForm({ accentColor: hex })}
            />
          </ProfileField>
          <ProfileField id="profile-appearance" label="Appearance" error={errors.appearance}>
            <textarea
              id="profile-appearance"
              className={styles.profileTextarea}
              rows={3}
              value={form.appearance}
              maxLength={PROTAGONIST_LIMITS.appearance}
              placeholder="What people see at a glance — build, hair, clothes, the way they carry themselves…"
              spellCheck={false}
              aria-invalid={errors.appearance ? true : undefined}
              onChange={(event) => patchForm({ appearance: event.target.value })}
            />
          </ProfileField>
          <ProfileField id="profile-bio" label="Bio" error={errors.bio}>
            <textarea
              id="profile-bio"
              className={styles.profileTextarea}
              rows={3}
              value={form.bio}
              maxLength={PROTAGONIST_LIMITS.bio}
              placeholder="A few lines about who they are and what brought them here…"
              spellCheck={false}
              aria-invalid={errors.bio ? true : undefined}
              onChange={(event) => patchForm({ bio: event.target.value })}
            />
          </ProfileField>
          {saveError && (
            <p className={styles.profileFieldError} role="alert">
              {saveError}
            </p>
          )}
          <div className={styles.profileActions}>
            <button type="submit" className={styles.profileSave} disabled={saving}>
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className={styles.appScreen}>
      <button
        type="button"
        className={`${styles.appCard} ${styles.appCardPad} ${styles.profileCard} ${styles.profileCardButton}`}
        aria-label="Edit profile"
        onClick={startEditing}
      >
        <span
          className={`${styles.avatar} ${styles.avatarLg}`}
          style={avatarStyle(protagonist.accentColor)}
          aria-hidden="true"
        >
          {initialsOf(name)}
        </span>
        <span className={styles.profileWho}>
          <span className={styles.profileName}>{name}</span>
          <span className={styles.rSub}>{metaLine}</span>
        </span>
      </button>
      {savedNote && (
        <div className={styles.pendingNote} role="status">
          {savedNote}
        </div>
      )}

      <div className={styles.appSectionTitle}>Stats</div>
      <div className={styles.statGrid}>
        {STAT_ROWS.map(([id, label]) => {
          const value = protagonist.stats[id];
          return (
            <div key={id} className={styles.statCard}>
              <div className={styles.statK}>{label}</div>
              <div className={styles.statV}>
                {qualityLabel(value)} · {value}
              </div>
              <div className={styles.bar}>
                <span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
              </div>
            </div>
          );
        })}
      </div>

      <div className={styles.appSectionTitle}>Discovered skills</div>
      {protagonist.skills.length > 0 ? (
        <div className={styles.chipsRow}>
          {protagonist.skills.map((skill) => (
            <span key={skill.id} className={styles.skillChip}>
              <strong>{resolveCityTag(skill.name, cityName)}</strong>
              <em>
                {skillLevelLabel(skill.progress)} · {skill.progress}
              </em>
            </span>
          ))}
        </div>
      ) : (
        <div className={styles.emptyNote}>No skills discovered yet.</div>
      )}

      <div className={styles.appSectionTitle}>Money</div>
      <div className={styles.appCard}>
        <div className={styles.appRow}>
          <span className={`${styles.ico} ${styles.icoGreen}`}>
            <HubIcon name="wallet" />
          </span>
          <div className={styles.rMain}>
            <div className={styles.rTitle}>{formatMoney(save.cash)}</div>
            <div className={styles.rSub}>cash on hand</div>
          </div>
          <span className={styles.rSide}>
            <span className={styles.calBadge} data-variant="rent">
              Rent {rentDueShort}
            </span>
          </span>
        </div>
        <div className={styles.appRow}>
          <span className={styles.ico}>
            <HubIcon name="bookmark" />
          </span>
          <div className={styles.rMain}>
            <div className={styles.rTitle}>{formatMoney(snapshot.rent)} rent</div>
            <div className={styles.rSub}>due {rentDueShort} · no missed rents</div>
          </div>
        </div>
        <div className={styles.appRow}>
          <span className={styles.ico}>
            <HubIcon name="star" />
          </span>
          <div className={styles.rMain}>
            <div className={styles.rTitle}>No job yet</div>
            <div className={styles.rSub}>Ask around town to find work</div>
          </div>
        </div>
      </div>
    </div>
  );
}
