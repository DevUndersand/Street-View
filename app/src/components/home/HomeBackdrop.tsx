import { useEffect, useState } from 'react';
import { readPlaceImageBlob } from '@/city/placeImages';
import { placeholderTargetFromPath } from '@/city/placeholders';
import type { TimeOfDayId } from '@/city/timeOfDay';
import { platform } from '@/platform';
import type { SnapshotPlace } from '@/wizard/setup';
import styles from './HomeScreen.module.css';

interface HomeBackdropProps {
  /** The current home or scene place from the active save snapshot. */
  place: SnapshotPlace | null;
  /** Current time-of-day slot; its background/placeholder is preferred. */
  slot: TimeOfDayId;
}

/**
 * Full-bleed location backdrop for the desk area.
 *
 * Uses the location's background image for the current time of day when one
 * exists: run-only uploads carry a data URL; library backgrounds are read from
 * Data/Places/<id>/images/. If there is no usable background for that exact
 * slot, falls back to the location type's placeholder image for that time of
 * day (Data/Places/Placeholders/<type>/<time>.<ext>). With neither, the
 * backdrop stays blank (the app's base background color).
 */
export function HomeBackdrop({ place, slot }: HomeBackdropProps) {
  const images = place?.images ?? [];
  const image = images.find((item) => item.time === slot) ?? null;
  const placeId = place?.id ?? null;
  const backdrop = place?.backdrop ?? null;
  const dataUrl = image?.dataUrl ?? null;
  const file = image?.file ?? null;

  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);

  useEffect(() => {
    setResolvedUrl(null);
    if (dataUrl) return;
    let cancelled = false;
    let objectUrl: string | null = null;

    const applyBlob = (blob: Blob | null): boolean => {
      if (cancelled || !blob) return false;
      objectUrl = URL.createObjectURL(blob);
      setResolvedUrl(objectUrl);
      return true;
    };

    void (async () => {
      try {
        // 1. The location's own background for this time of day.
        if (placeId && file) {
          const blob = await readPlaceImageBlob(platform.places, placeId, file);
          if (applyBlob(blob)) return;
        }
        // 2. Fallback: the placeholder image for this location type and time.
        if (!backdrop) return;
        const paths = await platform.places.listPlaceholderImages();
        if (cancelled) return;
        const placeholderPath = paths.find((path) => {
          const target = placeholderTargetFromPath(path);
          return target !== null && target.type === backdrop && target.time === slot;
        });
        if (!placeholderPath) return;
        const blob = await platform.places.readPlaceholderImage(placeholderPath);
        applyBlob(blob);
      } catch {
        /* Missing background/placeholder - leave the backdrop blank. */
      }
    })();

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [placeId, dataUrl, file, backdrop, slot]);

  const src = dataUrl ?? resolvedUrl;

  return (
    <div className={styles.backdrop} aria-hidden="true">
      {src && <img className={styles.backdropImage} src={src} alt="" draggable={false} />}
      {src && <div className={styles.veil} />}
    </div>
  );
}
