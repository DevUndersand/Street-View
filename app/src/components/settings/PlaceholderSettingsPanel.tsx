import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { platform } from '@/platform';
import { BACKDROP_IDS, BACKDROP_LABELS, type BackdropPreset } from '@/city/city';
import { PLACEHOLDERS_DISPLAY_PATH, isImageFile } from '@/city/placeImages';
import {
  characterPlaceholderImagePath,
  isCharacterPlaceholderPath,
  placeholderImagePath,
  placeholderTargetFromPath,
} from '@/city/placeholders';
import { TIME_OF_DAY_IDS, TIME_OF_DAY_LABELS, type TimeOfDayId } from '@/city/timeOfDay';
import styles from './PlaceholderSettingsPanel.module.css';

interface PlaceholderEntry {
  path: string;
  url: string;
}

type GroupId = BackdropPreset | 'character';
type SlotKey = `${BackdropPreset}:${TimeOfDayId}` | 'character:image';

const CHARACTER_GROUP: GroupId = 'character';
const CHARACTER_SLOT_KEY: SlotKey = 'character:image';
const CHARACTER_PLACEHOLDER_LABEL = 'Character image';

function slotKey(type: BackdropPreset, time: TimeOfDayId): SlotKey {
  return `${type}:${time}`;
}

/**
 * Placeholders tab: upload one placeholder backdrop image per location type
 * and time of day, plus one character image placeholder for cast without a
 * portrait. Files are saved immediately to
 * Data/Places/Placeholders/<type>/<slot>.<ext> (or the browser-local equivalent
 * when no local folder server is available).
 */
export function PlaceholderSettingsPanel() {
  const [images, setImages] = useState<Partial<Record<SlotKey, PlaceholderEntry>>>({});
  const [loading, setLoading] = useState(true);
  const [busySlot, setBusySlot] = useState<SlotKey | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [openGroup, setOpenGroup] = useState<GroupId | null>(null);
  const urlsRef = useRef<Map<SlotKey, string>>(new Map());

  useEffect(() => {
    const urls = urlsRef.current;
    let cancelled = false;
    void (async () => {
      try {
        const paths = await platform.places.listPlaceholderImages();
        const latestBySlot = new Map<SlotKey, string>();
        for (const path of paths) {
          if (isCharacterPlaceholderPath(path)) {
            latestBySlot.set(CHARACTER_SLOT_KEY, path);
            continue;
          }
          const target = placeholderTargetFromPath(path);
          if (target) latestBySlot.set(slotKey(target.type, target.time), path);
        }
        for (const [key, path] of latestBySlot) {
          const blob = await platform.places.readPlaceholderImage(path);
          if (cancelled) break;
          if (!blob) continue;
          const url = URL.createObjectURL(blob);
          const previous = urls.get(key);
          if (previous) URL.revokeObjectURL(previous);
          urls.set(key, url);
          setImages((current) => ({ ...current, [key]: { path, url } }));
        }
      } catch (caught) {
        if (!cancelled) {
          setError(
            `Could not load placeholder images: ${caught instanceof Error ? caught.message : String(caught)}`,
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      for (const url of urls.values()) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  const clearPreview = (key: SlotKey) => {
    const previous = urlsRef.current.get(key);
    if (previous) URL.revokeObjectURL(previous);
    urlsRef.current.delete(key);
  };

  const uploadPlaceholder = async (key: SlotKey, label: string, path: string, file: File) => {
    setBusySlot(key);
    setError(null);
    setNote(null);
    try {
      await platform.places.writePlaceholderImage(path, file);
      const url = URL.createObjectURL(file);
      clearPreview(key);
      urlsRef.current.set(key, url);
      setImages((current) => ({ ...current, [key]: { path, url } }));
      setNote(`Saved ${label} placeholder as ${path}.`);
    } catch (caught) {
      setError(
        `Could not save the ${label} placeholder: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    } finally {
      setBusySlot(null);
    }
  };

  const handleUpload = async (
    type: BackdropPreset,
    time: TimeOfDayId,
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    try {
      input.value = '';
    } catch {
      /* some browsers disallow programmatic reset — harmless */
    }
    if (!file || busySlot) return;
    const label = `${BACKDROP_LABELS[type]} ${TIME_OF_DAY_LABELS[time]}`;
    if (!isImageFile(file)) {
      setError('Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).');
      setNote(null);
      return;
    }

    const path = placeholderImagePath(type, time, file.name, file.type || 'image/png');
    await uploadPlaceholder(slotKey(type, time), label, path, file);
  };

  const handleCharacterUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0] ?? null;
    try {
      input.value = '';
    } catch {
      /* some browsers disallow programmatic reset — harmless */
    }
    if (!file || busySlot) return;
    if (!isImageFile(file)) {
      setError('Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).');
      setNote(null);
      return;
    }

    const path = characterPlaceholderImagePath(file.name, file.type || 'image/png');
    await uploadPlaceholder(CHARACTER_SLOT_KEY, CHARACTER_PLACEHOLDER_LABEL, path, file);
  };

  const removePlaceholder = async (key: SlotKey, label: string, path: string) => {
    if (busySlot) return;
    setBusySlot(key);
    setError(null);
    setNote(null);
    try {
      await platform.places.deletePlaceholderImage(path);
      clearPreview(key);
      setImages((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
      setNote(`Removed ${label} placeholder.`);
    } catch (caught) {
      setError(
        `Could not remove the ${label} placeholder: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    } finally {
      setBusySlot(null);
    }
  };

  const handleRemove = async (type: BackdropPreset, time: TimeOfDayId, path: string) => {
    const label = `${BACKDROP_LABELS[type]} ${TIME_OF_DAY_LABELS[time]}`;
    await removePlaceholder(slotKey(type, time), label, path);
  };

  const controlsDisabled = loading || busySlot !== null;

  const toggleGroup = (group: GroupId) => {
    setOpenGroup((current) => (current === group ? null : group));
  };

  const characterEntry = images[CHARACTER_SLOT_KEY];
  const characterOpen = openGroup === CHARACTER_GROUP;
  const characterBusy = busySlot === CHARACTER_SLOT_KEY;

  return (
    <div className={styles.wrap}>
      <p className={styles.intro}>
        Upload one placeholder backdrop image per location type and time of day, plus one character
        image placeholder for cast members without a portrait. Images are saved as{' '}
        <code>{PLACEHOLDERS_DISPLAY_PATH}/&lt;type&gt;/&lt;time&gt;.&lt;ext&gt;</code> or{' '}
        <code>{PLACEHOLDERS_DISPLAY_PATH}/character/image.&lt;ext&gt;</code> and replace any
        previous image for that slot.
      </p>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      {note && (
        <p className={styles.note} role="status">
          {note}
        </p>
      )}
      {loading && (
        <p className={styles.loading} role="status">
          Loading placeholder images…
        </p>
      )}
      <div className={styles.typeList} role="list" aria-label="Character placeholders">
        <section
          className={styles.typeGroup}
          role="listitem"
          aria-label="Character image placeholder"
        >
          <h3 className={styles.typeHeading}>
            <button
              type="button"
              className={styles.typeToggle}
              aria-expanded={characterOpen}
              aria-controls="placeholder-group-character"
              aria-label="Character image placeholders"
              onClick={() => toggleGroup(CHARACTER_GROUP)}
            >
              <span className={styles.typeName}>{CHARACTER_PLACEHOLDER_LABEL}</span>
              <code className={styles.typePath}>character/</code>
              <span className={styles.typeCount} aria-hidden="true">
                {characterEntry ? 1 : 0}/1
              </span>
              <span
                className={`${styles.typeChevron} ${characterOpen ? styles.typeChevronOpen : ''}`}
                aria-hidden="true"
              >
                ▾
              </span>
            </button>
          </h3>
          <div id="placeholder-group-character" className={styles.timeGrid} hidden={!characterOpen}>
            <div
              className={styles.card}
              role="group"
              aria-label={`${CHARACTER_PLACEHOLDER_LABEL} placeholder`}
            >
              <div className={styles.cardHead}>
                <span className={styles.timeName}>{CHARACTER_PLACEHOLDER_LABEL}</span>
                <span className={styles.fileName} title={characterEntry?.path}>
                  {characterEntry ? characterEntry.path.split('/')[1] : 'No image'}
                </span>
              </div>
              <div className={styles.preview}>
                {characterEntry ? (
                  <img
                    src={characterEntry.url}
                    alt={`${CHARACTER_PLACEHOLDER_LABEL} placeholder preview`}
                  />
                ) : (
                  <span className={styles.empty} aria-hidden="true">
                    —
                  </span>
                )}
              </div>
              <div className={styles.actions}>
                <label
                  className={`${styles.uploadBtn} ${controlsDisabled ? styles.disabled : ''}`}
                  aria-disabled={controlsDisabled || undefined}
                >
                  {characterBusy ? 'Saving…' : characterEntry ? 'Replace' : 'Upload'}
                  <input
                    type="file"
                    accept="image/*"
                    className={styles.fileInput}
                    aria-label={`${CHARACTER_PLACEHOLDER_LABEL} placeholder image`}
                    disabled={controlsDisabled}
                    onChange={(event) => void handleCharacterUpload(event)}
                  />
                </label>
                {characterEntry && (
                  <button
                    type="button"
                    className={styles.removeBtn}
                    disabled={controlsDisabled}
                    onClick={() =>
                      void removePlaceholder(
                        CHARACTER_SLOT_KEY,
                        CHARACTER_PLACEHOLDER_LABEL,
                        characterEntry.path,
                      )
                    }
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>
      </div>
      <div className={styles.typeList} role="list" aria-label="Location placeholders">
        {BACKDROP_IDS.map((type) => {
          const label = BACKDROP_LABELS[type];
          const open = openGroup === type;
          const uploadedCount = TIME_OF_DAY_IDS.filter(
            (time) => images[slotKey(type, time)],
          ).length;
          const bodyId = `placeholder-type-${type}`;
          return (
            <section
              key={type}
              className={styles.typeGroup}
              role="listitem"
              aria-label={`${label} placeholders`}
            >
              <h3 className={styles.typeHeading}>
                <button
                  type="button"
                  className={styles.typeToggle}
                  aria-expanded={open}
                  aria-controls={bodyId}
                  aria-label={`${label} placeholders`}
                  onClick={() => toggleGroup(type)}
                >
                  <span className={styles.typeName}>{label}</span>
                  <code className={styles.typePath}>{type}/</code>
                  <span className={styles.typeCount} aria-hidden="true">
                    {uploadedCount}/{TIME_OF_DAY_IDS.length}
                  </span>
                  <span
                    className={`${styles.typeChevron} ${open ? styles.typeChevronOpen : ''}`}
                    aria-hidden="true"
                  >
                    ▾
                  </span>
                </button>
              </h3>
              <div id={bodyId} className={styles.timeGrid} hidden={!open}>
                {TIME_OF_DAY_IDS.map((time) => {
                  const key = slotKey(type, time);
                  const entry = images[key];
                  const timeLabel = TIME_OF_DAY_LABELS[time];
                  const labelAndTime = `${label} ${timeLabel}`;
                  const busy = busySlot === key;
                  return (
                    <div
                      key={time}
                      className={styles.card}
                      role="group"
                      aria-label={`${labelAndTime} placeholder`}
                    >
                      <div className={styles.cardHead}>
                        <span className={styles.timeName}>{timeLabel}</span>
                        <span className={styles.fileName} title={entry?.path}>
                          {entry ? entry.path.split('/')[1] : 'No image'}
                        </span>
                      </div>
                      <div className={styles.preview}>
                        {entry ? (
                          <img src={entry.url} alt={`${labelAndTime} placeholder preview`} />
                        ) : (
                          <span className={styles.empty} aria-hidden="true">
                            —
                          </span>
                        )}
                      </div>
                      <div className={styles.actions}>
                        <label
                          className={`${styles.uploadBtn} ${controlsDisabled ? styles.disabled : ''}`}
                          aria-disabled={controlsDisabled || undefined}
                        >
                          {busy ? 'Saving…' : entry ? 'Replace' : 'Upload'}
                          <input
                            type="file"
                            accept="image/*"
                            className={styles.fileInput}
                            aria-label={`${labelAndTime} placeholder image`}
                            disabled={controlsDisabled}
                            onChange={(event) => void handleUpload(type, time, event)}
                          />
                        </label>
                        {entry && (
                          <button
                            type="button"
                            className={styles.removeBtn}
                            disabled={controlsDisabled}
                            onClick={() => void handleRemove(type, time, entry.path)}
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
