import { useEffect, useRef, useState, type ChangeEvent, type PointerEvent } from 'react';
import { initialsOf } from '@/components/home/hubFormat';
import { platform } from '@/platform';
import { avatarStyle } from '@/ui/avatarStyle';
import type { DraftImage } from './types';
import styles from './CharacterIconEditor.module.css';

const ICON_OUTPUT_SIZE = 256;

interface CharacterIconEditorProps {
  characterId: string | null;
  characterName: string;
  accentColor: string;
  iconImage: DraftImage | null;
  spriteImage: DraftImage | null;
  onUploadIcon: (event: ChangeEvent<HTMLInputElement>) => void;
  onCaptureIcon: (file: File) => void;
  onRemoveIcon: (imageKey: string) => void;
  onDone: () => void;
}

function useDraftImageUrl(characterId: string | null, image: DraftImage | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    setUrl(null);
    if (!image) return;
    if (image.pending) {
      setUrl(image.pending.previewUrl);
      return;
    }
    if (!characterId || !image.existing) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void platform.characters
      .readImage(characterId, image.existing.file)
      .then((blob) => {
        if (cancelled || !blob) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        /* missing image */
      });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [characterId, image?.key, image?.pending?.previewUrl, image?.existing?.file]);

  return url;
}

/**
 * Character icon editor inside Sprite Studio:
 *   - Shows live square previews (large + phone avatar size) with color/initials fallback.
 *   - Lets the user upload any square/rectangular image or remove the current icon.
 *   - Lets the user drag & resize a square crop box over the active sprite to capture a
 *     256×256 PNG face icon.
 */
export function CharacterIconEditor({
  characterId,
  characterName,
  accentColor,
  iconImage,
  spriteImage,
  onUploadIcon,
  onCaptureIcon,
  onRemoveIcon,
  onDone,
}: CharacterIconEditorProps) {
  const iconUrl = useDraftImageUrl(characterId, iconImage);
  const spriteUrl = useDraftImageUrl(characterId, spriteImage);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [rendered, setRendered] = useState<{ w: number; h: number } | null>(null);
  /** Crop square size as a fraction of min(naturalWidth, naturalHeight). */
  const [sizeFrac, setSizeFrac] = useState(0.32);
  /** Top-left corner of the crop square in natural-pixel coordinates (normalized 0..1). */
  const [normPos, setNormPos] = useState<{ x: number; y: number }>({ x: 0.34, y: 0.08 });
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNatural(null);
    setRendered(null);
    setError(null);
  }, [spriteUrl]);

  const fallbackStyle = avatarStyle(accentColor);
  const initials = initialsOf(characterName.trim() || '?');

  const computeNaturalSquare = (nat: { w: number; h: number }, frac: number, pos: { x: number; y: number }) => {
    const side = Math.max(16, Math.round(Math.min(nat.w, nat.h) * frac));
    const maxX = Math.max(0, nat.w - side);
    const maxY = Math.max(0, nat.h - side);
    const x = Math.max(0, Math.min(maxX, Math.round(pos.x * nat.w)));
    const y = Math.max(0, Math.min(maxY, Math.round(pos.y * nat.h)));
    return { x, y, side };
  };

  const square = natural ? computeNaturalSquare(natural, sizeFrac, normPos) : null;
  const scaleX = natural && rendered && natural.w > 0 ? rendered.w / natural.w : 1;
  const scaleY = natural && rendered && natural.h > 0 ? rendered.h / natural.h : 1;

  const handleImgLoad = (): void => {
    const img = imgRef.current;
    if (!img) return;
    setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    setRendered({ w: img.clientWidth, h: img.clientHeight });
    // Center horizontally near the top (where faces usually sit on full-body sprites).
    const side = Math.min(img.naturalWidth, img.naturalHeight) * sizeFrac;
    setNormPos({
      x: Math.max(0, (img.naturalWidth - side) / 2 / img.naturalWidth),
      y: Math.max(0, (img.naturalHeight * 0.06) / img.naturalHeight),
    });
  };

  useEffect(() => {
    const img = imgRef.current;
    if (!img || !natural) return;
    const update = () => setRendered({ w: img.clientWidth, h: img.clientHeight });
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [natural]);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>): void => {
    if (!natural || !rendered) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: normPos.x,
      originY: normPos.y,
    };
  };

  const handlePointerMove = (event: PointerEvent<HTMLDivElement>): void => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !natural || !rendered || rendered.w === 0 || rendered.h === 0) {
      return;
    }
    const dx = (event.clientX - drag.startX) / rendered.w;
    const dy = (event.clientY - drag.startY) / rendered.h;
    const side = Math.min(natural.w, natural.h) * sizeFrac;
    const maxX = Math.max(0, (natural.w - side) / natural.w);
    const maxY = Math.max(0, (natural.h - side) / natural.h);
    setNormPos({
      x: Math.max(0, Math.min(maxX, drag.originX + dx)),
      y: Math.max(0, Math.min(maxY, drag.originY + dy)),
    });
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>): void => {
    if (dragRef.current?.pointerId === event.pointerId) {
      dragRef.current = null;
    }
  };

  const handleCapture = async (): Promise<void> => {
    const img = imgRef.current;
    if (!img || !natural || !square) return;
    setCapturing(true);
    setError(null);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = ICON_OUTPUT_SIZE;
      canvas.height = ICON_OUTPUT_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas is unavailable in this browser.');
      ctx.drawImage(
        img,
        square.x,
        square.y,
        square.side,
        square.side,
        0,
        0,
        ICON_OUTPUT_SIZE,
        ICON_OUTPUT_SIZE,
      );
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((out) => resolve(out), 'image/png'),
      );
      if (!blob) throw new Error('Could not encode cropped PNG.');
      onCaptureIcon(new File([blob], 'icon.png', { type: 'image/png' }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Failed to capture icon.');
    } finally {
      setCapturing(false);
    }
  };

  return (
    <div className={styles.wrapper}>
      <aside className={styles.left}>
        <span className={styles.sectionLabel}>Current icon</span>
        <div className={styles.previewRow}>
          <div className={styles.previewLarge} style={iconUrl ? undefined : fallbackStyle}>
            {iconUrl ? (
              <img src={iconUrl} alt={characterName} className={styles.previewImg} />
            ) : (
              <span>{initials}</span>
            )}
          </div>
          <div className={styles.previewSmall} style={iconUrl ? undefined : fallbackStyle}>
            {iconUrl ? (
              <img src={iconUrl} alt="" aria-hidden="true" className={styles.previewImg} />
            ) : (
              <span>{initials}</span>
            )}
          </div>
        </div>
        <p className={styles.hint}>
          Square avatar shown in Contacts and Messaging. Uses the character&apos;s accent color and
          initials when no icon is set.
        </p>

        <div className={styles.actions}>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className={styles.hiddenInput}
            onChange={onUploadIcon}
          />
          <button type="button" className={styles.btn} onClick={() => fileInputRef.current?.click()}>
            Upload icon…
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={!iconImage}
            onClick={() => {
              if (iconImage) onRemoveIcon(iconImage.key);
            }}
          >
            Remove icon (use initials)
          </button>
          <button type="button" className={styles.primaryBtn} onClick={onDone}>
            Done
          </button>
        </div>
      </aside>

      <section className={styles.right} aria-label="Capture square icon from sprite">
        <span className={styles.sectionLabel}>Capture square from sprite</span>
        {spriteUrl ? (
          <>
            <div className={styles.cropStageWrap}>
              <div className={styles.cropStage}>
                <img
                  ref={imgRef}
                  src={spriteUrl}
                  alt={`Crop source for ${characterName}`}
                  className={styles.cropSource}
                  onLoad={handleImgLoad}
                  draggable={false}
                />
                {square && rendered && (
                  <div
                    className={styles.cropBox}
                    role="application"
                    aria-label="Draggable square crop area"
                    style={{
                      left: `${square.x * scaleX}px`,
                      top: `${square.y * scaleY}px`,
                      width: `${square.side * scaleX}px`,
                      height: `${square.side * scaleY}px`,
                    }}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={handlePointerUp}
                    onPointerCancel={handlePointerUp}
                  />
                )}
              </div>
            </div>

            <div className={styles.cropControls}>
              <label className={styles.sliderLabel}>
                <span>Square size ({Math.round(sizeFrac * 100)}%)</span>
                <input
                  type="range"
                  min={0.15}
                  max={1}
                  step={0.01}
                  value={sizeFrac}
                  className={styles.slider}
                  onChange={(event) => setSizeFrac(Number(event.target.value))}
                />
              </label>
              <div className={styles.controlButtons}>
                <button
                  type="button"
                  className={styles.primaryBtn}
                  disabled={!square || capturing}
                  onClick={() => void handleCapture()}
                >
                  {capturing ? 'Capturing…' : 'Capture square'}
                </button>
              </div>
            </div>
            {error && (
              <p className={styles.error} role="alert">
                {error}
              </p>
            )}
          </>
        ) : (
          <div className={styles.emptyCrop}>
            No sprite selected for this outfit yet. Upload or generate a sprite first, or upload an
            icon image directly on the left.
          </div>
        )}
      </section>
    </div>
  );
}
