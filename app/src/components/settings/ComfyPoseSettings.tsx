import { useEffect, useId, useState, type FormEvent } from 'react';
import { platform } from '@/platform';
import type { ComfyPosePreset, ComfyPoseSaveInput } from '@/imagegen/comfyuiTypes';
import styles from './ComfyUiSettingsPanel.module.css';

const SKELETON_MIMES = new Set(['image/png', 'image/jpeg', 'image/jpg', 'image/webp']);

function errorText(caught: unknown): string {
  return caught instanceof Error ? caught.message : String(caught);
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the skeleton image.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Settings → ComfyUI pose presets: add/edit/remove pose presets, each pairing a
 * pose tag with a skeleton image stored under Data/ComfyUI/poses/.
 */
export function ComfyPoseSettings() {
  const [poses, setPoses] = useState<ComfyPosePreset[]>([]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [tag, setTag] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [formVersion, setFormVersion] = useState(0);
  const idPrefix = useId();

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const list = await platform.comfyui.listPoses();
        if (!cancelled) {
          setPoses(list);
          setError(null);
        }
      } catch (caught) {
        if (!cancelled) setError(errorText(caught));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const created: string[] = [];
    void Promise.all(
      poses.map(async (pose) => {
        try {
          const blob = await platform.comfyui.readPoseImage(pose.id);
          if (cancelled) return null;
          const url = URL.createObjectURL(blob);
          created.push(url);
          return [pose.id, url] as const;
        } catch {
          return null;
        }
      }),
    ).then((entries) => {
      if (cancelled) return;
      setThumbs(
        Object.fromEntries(
          entries.filter((entry): entry is readonly [string, string] => entry !== null),
        ),
      );
    });
    return () => {
      cancelled = true;
      for (const url of created) URL.revokeObjectURL(url);
    };
  }, [poses]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setTag('');
    setFile(null);
    setFormVersion((version) => version + 1);
  };

  const startEdit = (pose: ComfyPosePreset) => {
    setEditingId(pose.id);
    setName(pose.name);
    setTag(pose.tag);
    setFile(null);
    setFormVersion((version) => version + 1);
    setError(null);
    setNote(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!name.trim()) {
      setError('Pose name is required.');
      return;
    }
    if (!tag.trim()) {
      setError('Pose tag is required.');
      return;
    }
    if (!editingId && !file) {
      setError('Choose a skeleton image (PNG, JPEG, or WebP).');
      return;
    }
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      let image: ComfyPoseSaveInput['image'];
      if (file) {
        const mime = (file.type || 'image/png').toLowerCase();
        if (!SKELETON_MIMES.has(mime)) {
          throw new Error('Choose a PNG, JPEG, or WebP skeleton image.');
        }
        image = {
          name: file.name || 'skeleton.png',
          mime: mime === 'image/jpg' ? 'image/jpeg' : mime,
          dataUrl: await readFileAsDataUrl(file),
        };
      }
      const wasEditing = Boolean(editingId);
      const next = await platform.comfyui.savePose({
        ...(editingId ? { id: editingId } : {}),
        name: name.trim(),
        tag: tag.trim(),
        ...(image ? { image } : {}),
      });
      setPoses(next);
      setNote(wasEditing ? 'Pose preset saved.' : 'Pose preset added.');
      resetForm();
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      const next = await platform.comfyui.deletePose(id);
      setPoses(next);
      if (editingId === id) resetForm();
      setNote('Pose preset removed.');
    } catch (caught) {
      setError(errorText(caught));
    } finally {
      setBusy(false);
    }
  };

  const openPosesFolder = async () => {
    setError(null);
    try {
      await platform.comfyui.openFolder({ kind: 'poses' });
    } catch (caught) {
      setError(errorText(caught));
    }
  };

  const nameId = `${idPrefix}-pose-name`;
  const tagId = `${idPrefix}-pose-tag`;
  const fileId = `${idPrefix}-pose-file`;

  return (
    <section className={styles.card}>
      <div className={styles.cardHead}>
        <div>
          <h3 className={styles.cardTitle}>Pose presets</h3>
          <p className={styles.hint}>
            Pair each pose skeleton image with its matching pose tag. Presets are stored under{' '}
            <code>Data/ComfyUI/poses/</code> for sprite generation.
          </p>
        </div>
        <button type="button" className={styles.smallBtn} onClick={() => void openPosesFolder()}>
          Open poses folder
        </button>
      </div>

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

      {loading ? (
        <p className={styles.muted}>Loading poses…</p>
      ) : poses.length === 0 ? (
        <p className={styles.hint}>
          No pose presets yet. Add a pose below with its tag and skeleton image.
        </p>
      ) : (
        <ul className={styles.poseList} aria-label="Pose presets">
          {poses.map((pose) => (
            <li key={pose.id} className={styles.poseRow} data-pose-id={pose.id}>
              <span className={styles.poseThumb}>
                {thumbs[pose.id] ? (
                  <img src={thumbs[pose.id]} alt={`${pose.name} skeleton`} />
                ) : (
                  <span className={styles.muted}>—</span>
                )}
              </span>
              <span className={styles.modelInfo}>
                <span className={styles.modelLabel}>{pose.name}</span>
                <code className={styles.poseTag}>{pose.tag}</code>
                <span className={styles.modelPath}>{pose.imageFile}</span>
              </span>
              <span className={styles.modelSide}>
                <button
                  type="button"
                  className={styles.smallBtn}
                  aria-label={`Edit pose ${pose.name}`}
                  disabled={busy}
                  onClick={() => startEdit(pose)}
                >
                  Edit
                </button>
                <button
                  type="button"
                  className={styles.smallBtn}
                  aria-label={`Remove pose ${pose.name}`}
                  disabled={busy}
                  onClick={() => void remove(pose.id)}
                >
                  Remove
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}

      <form
        className={styles.poseForm}
        aria-label={editingId ? 'Edit pose' : 'Add pose'}
        onSubmit={submit}
      >
        <h4 className={styles.subTitle}>
          {editingId ? `Edit pose: ${name || 'Pose'}` : 'Add pose'}
        </h4>
        <div className={styles.poseFormGrid}>
          <label className={styles.field} htmlFor={nameId}>
            <span className={styles.fieldLabel}>Pose name</span>
            <input
              id={nameId}
              className={styles.input}
              type="text"
              value={name}
              maxLength={80}
              spellCheck={false}
              placeholder="e.g. Folded hands"
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
            />
          </label>
          <label className={styles.field} htmlFor={tagId}>
            <span className={styles.fieldLabel}>Pose tag</span>
            <input
              id={tagId}
              className={styles.input}
              type="text"
              value={tag}
              maxLength={400}
              spellCheck={false}
              placeholder="e.g. own_hands_together"
              onChange={(event) => {
                setTag(event.target.value);
                setError(null);
              }}
            />
          </label>
        </div>
        <label className={styles.field} htmlFor={fileId}>
          <span className={styles.fieldLabel}>Skeleton image</span>
          <input
            key={formVersion}
            id={fileId}
            className={styles.poseFileInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={(event) => {
              const picked = event.currentTarget.files?.[0] ?? null;
              setFile(picked);
              setError(null);
            }}
          />
        </label>
        <span className={styles.modelNote}>
          {file
            ? `Selected: ${file.name}`
            : editingId
              ? 'Leave empty to keep the current skeleton image.'
              : 'PNG, JPEG, or WebP skeleton image.'}
        </span>
        <div className={styles.actions}>
          <button type="submit" className={styles.btnPrimary} disabled={busy || loading}>
            <span className={styles.unskew}>
              {busy ? 'Saving…' : editingId ? 'Save pose' : 'Add pose'}
            </span>
          </button>
          {editingId && (
            <button type="button" className={styles.btnGhost} disabled={busy} onClick={resetForm}>
              <span className={styles.unskew}>Cancel</span>
            </button>
          )}
        </div>
      </form>
    </section>
  );
}
