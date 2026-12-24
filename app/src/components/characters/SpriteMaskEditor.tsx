import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import { createPortal } from 'react-dom';
import type { MoodId } from '@/characters/bible';
import { platform } from '@/platform';
import type { DraftImage } from './types';
import styles from './SpriteMaskEditor.module.css';

type Tool = 'erase' | 'restore' | 'pan';
type BgMode = 'dark' | 'magenta' | 'checker';

interface SpriteMaskEditorProps {
  characterId: string | null;
  draftCharacterId: string;
  outfitId: string;
  outfitName: string;
  /** The sprite currently selected to paint on. */
  targetImage: DraftImage;
  targetMood: MoodId;
  /** All mood images in the active outfit (for "Apply to all moods"). */
  outfitImages: DraftImage[];
  onSave: (updates: { mood: MoodId; file: File }[]) => void;
  onCancel: () => void;
}

const MAX_UNDO = 20;

async function loadImageBlob(characterId: string | null, image: DraftImage): Promise<Blob | null> {
  if (image.pending) return image.pending.blob;
  if (image.existing && characterId) {
    return platform.characters.readImage(characterId, image.existing.file);
  }
  return null;
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode image.'));
    img.src = src;
  });
}

function canvasToPngFile(canvas: HTMLCanvasElement, name: string): Promise<File> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error('Could not encode edited PNG.'));
          return;
        }
        const safeName = name.toLowerCase().endsWith('.png')
          ? name
          : `${name.replace(/\.[^.]+$/, '')}.png`;
        resolve(new File([blob], safeName, { type: 'image/png' }));
      },
      'image/png',
    );
  });
}

function stampBrush(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  diameter: number,
  hard: boolean,
): void {
  if (diameter <= 1) {
    ctx.fillStyle = hard ? 'rgba(0,0,0,1)' : 'rgba(0,0,0,0.42)';
    ctx.fillRect(Math.floor(x), Math.floor(y), 1, 1);
    return;
  }
  const radius = diameter / 2;
  if (hard) {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,1)';
    ctx.fill();
    return;
  }
  const grad = ctx.createRadialGradient(x, y, 0, x, y, radius);
  grad.addColorStop(0, 'rgba(0,0,0,0.42)');
  grad.addColorStop(0.55, 'rgba(0,0,0,0.18)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Interactive canvas mask touch-up editor inside Sprite Studio.
 *   - Erase: paints transparency (fixes trapped white slivers / stray smudges).
 *   - Restore: paints back pixels from the un-masked base frame (node 70) when
 *     available, otherwise falls back to the sprite's original pre-edit pixels.
 *   - Apply to all moods: transfers only the edited alpha deltas + restored
 *     RGB pixels to every other mood in the active outfit so each expression's
 *     face remains completely intact.
 */
export function SpriteMaskEditor({
  characterId,
  draftCharacterId,
  outfitId,
  outfitName,
  targetImage,
  targetMood,
  outfitImages,
  onSave,
  onCancel,
}: SpriteMaskEditorProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const restoreCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const originalDataRef = useRef<ImageData | null>(null);
  const undoStackRef = useRef<ImageData[]>([]);
  const redoStackRef = useRef<ImageData[]>([]);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const panStartRef = useRef<{ clientX: number; clientY: number; panX: number; panY: number } | null>(
    null,
  );
  const spaceDownRef = useRef(false);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasBaseFrame, setHasBaseFrame] = useState(false);
  const [tool, setTool] = useState<Tool>('erase');
  const [bgMode, setBgMode] = useState<BgMode>('checker');
  const [brushSize, setBrushSize] = useState(20);
  const [hardBrush, setHardBrush] = useState(false);
  const [applyAll, setApplyAll] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [undoCount, setUndoCount] = useState(0);
  const [redoCount, setRedoCount] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  const fitToViewport = useCallback((imgW: number, imgH: number) => {
    const vp = viewportRef.current;
    if (!vp) return;
    const rect = vp.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const scale = Math.min((rect.width - 32) / imgW, (rect.height - 32) / imgH, 1.5);
    setZoom(Math.max(0.15, Math.min(4, Number(scale.toFixed(2)))));
    setPan({ x: 0, y: 0 });
  }, []);

  // Load target sprite + optional un-masked base frame from local ComfyUI bridge.
  useEffect(() => {
    let cancelled = false;
    const urlsToRevoke: string[] = [];

    void (async () => {
      setLoading(true);
      setError(null);
      try {
        const blob = await loadImageBlob(characterId, targetImage);
        if (!blob) throw new Error('Could not read this sprite image.');
        const spriteUrl = URL.createObjectURL(blob);
        urlsToRevoke.push(spriteUrl);
        const spriteImg = await loadHtmlImage(spriteUrl);
        if (cancelled) return;

        const canvas = canvasRef.current;
        if (!canvas) return;
        canvas.width = spriteImg.naturalWidth;
        canvas.height = spriteImg.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Could not initialize canvas.');
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(spriteImg, 0, 0);

        const original = ctx.getImageData(0, 0, canvas.width, canvas.height);
        originalDataRef.current = original;
        undoStackRef.current = [];
        redoStackRef.current = [];
        setUndoCount(0);
        setRedoCount(0);
        setDirty(false);

        // Default restore canvas = original sprite pixels.
        const restoreCanvas = document.createElement('canvas');
        restoreCanvas.width = canvas.width;
        restoreCanvas.height = canvas.height;
        const rCtx = restoreCanvas.getContext('2d', { willReadFrequently: true });
        if (rCtx) rCtx.drawImage(spriteImg, 0, 0);
        restoreCanvasRef.current = restoreCanvas;
        setHasBaseFrame(false);

        // Try fetching the un-masked base frame (node 70) for true un-erasing.
        const queryChar = (draftCharacterId || characterId || '').trim();
        if (queryChar && outfitId) {
          try {
            const res = await fetch(
              `/__sv/comfyui/base-frame?characterId=${encodeURIComponent(queryChar)}&outfitId=${encodeURIComponent(outfitId)}`,
            );
            if (res.ok && !cancelled) {
              const baseBlob = await res.blob();
              const baseUrl = URL.createObjectURL(baseBlob);
              urlsToRevoke.push(baseUrl);
              const baseImg = await loadHtmlImage(baseUrl);
              if (!cancelled && rCtx) {
                rCtx.clearRect(0, 0, restoreCanvas.width, restoreCanvas.height);
                rCtx.drawImage(baseImg, 0, 0, restoreCanvas.width, restoreCanvas.height);
                setHasBaseFrame(true);
              }
            }
          } catch {
            /* fall back gracefully to original sprite pixels */
          }
        }

        if (!cancelled) {
          setLoading(false);
          requestAnimationFrame(() => fitToViewport(canvas.width, canvas.height));
        }
      } catch (caught) {
        if (!cancelled) {
          setError(caught instanceof Error ? caught.message : String(caught));
          setLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const u of urlsToRevoke) URL.revokeObjectURL(u);
    };
  }, [characterId, draftCharacterId, fitToViewport, outfitId, targetImage]);

  const pushUndo = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const snap = ctx.getImageData(0, 0, canvas.width, canvas.height);
    undoStackRef.current.push(snap);
    if (undoStackRef.current.length > MAX_UNDO) undoStackRef.current.shift();
    redoStackRef.current = [];
    setUndoCount(undoStackRef.current.length);
    setRedoCount(0);
  }, []);

  const undo = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || undoStackRef.current.length === 0) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const current = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const prev = undoStackRef.current.pop()!;
    redoStackRef.current.push(current);
    ctx.putImageData(prev, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setDirty(undoStackRef.current.length > 0);
  }, []);

  const redo = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas || redoStackRef.current.length === 0) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const current = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const next = redoStackRef.current.pop()!;
    undoStackRef.current.push(current);
    ctx.putImageData(next, 0, 0);
    setUndoCount(undoStackRef.current.length);
    setRedoCount(redoStackRef.current.length);
    setDirty(true);
  }, []);

  // Keyboard shortcuts: E / R / H / [ / ] / Ctrl+Z / Space pan.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (event.code === 'Space') {
        spaceDownRef.current = true;
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        redo();
        return;
      }
      if (event.key.toLowerCase() === 'e') setTool('erase');
      if (event.key.toLowerCase() === 'r') setTool('restore');
      if (event.key.toLowerCase() === 'h') setTool('pan');
      if (event.key === '[') {
        setBrushSize((s) => (s <= 8 ? Math.max(1, s - 1) : Math.max(1, s - 4)));
      }
      if (event.key === ']') {
        setBrushSize((s) => (s < 8 ? Math.min(60, s + 1) : Math.min(60, s + 4)));
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') spaceDownRef.current = false;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [redo, undo]);

  const toCanvasPoint = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: ((clientX - rect.left) / rect.width) * canvas.width,
      y: ((clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const paintStroke = (from: { x: number; y: number }, to: { x: number; y: number }) => {
    const canvas = canvasRef.current;
    const restoreCanvas = restoreCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    const radius = brushSize / 2;
    const dist = Math.hypot(to.x - from.x, to.y - from.y);
    const step = brushSize <= 1 ? 0.5 : Math.max(1, radius * (hardBrush ? 0.25 : 0.4));
    const count = Math.max(1, Math.ceil(dist / step));

    if (tool === 'erase') {
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i <= count; i += 1) {
        const t = i / count;
        stampBrush(
          ctx,
          from.x + (to.x - from.x) * t,
          from.y + (to.y - from.y) * t,
          brushSize,
          hardBrush,
        );
      }
      ctx.restore();
      return;
    }

    if (tool === 'restore' && restoreCanvas) {
      // Paint restore mask on a tiny scratch region, then draw source pixels onto canvas.
      const pad = Math.ceil(radius + 2);
      const minX = Math.max(0, Math.floor(Math.min(from.x, to.x) - pad));
      const minY = Math.max(0, Math.floor(Math.min(from.y, to.y) - pad));
      const maxX = Math.min(canvas.width, Math.ceil(Math.max(from.x, to.x) + pad));
      const maxY = Math.min(canvas.height, Math.ceil(Math.max(from.y, to.y) + pad));
      const rw = maxX - minX;
      const rh = maxY - minY;
      if (rw <= 0 || rh <= 0) return;

      const patch = document.createElement('canvas');
      patch.width = rw;
      patch.height = rh;
      const pCtx = patch.getContext('2d');
      if (!pCtx) return;

      for (let i = 0; i <= count; i += 1) {
        const t = i / count;
        const x = from.x + (to.x - from.x) * t - minX;
        const y = from.y + (to.y - from.y) * t - minY;
        stampBrush(pCtx, x, y, brushSize, hardBrush);
      }
      pCtx.globalCompositeOperation = 'source-in';
      pCtx.drawImage(restoreCanvas, minX, minY, rw, rh, 0, 0, rw, rh);

      ctx.drawImage(patch, minX, minY);
    }
  };

  const handleMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (loading || event.button === 2) return;
    if (event.button === 1 || tool === 'pan' || spaceDownRef.current) {
      panStartRef.current = {
        clientX: event.clientX,
        clientY: event.clientY,
        panX: pan.x,
        panY: pan.y,
      };
      setIsPanning(true);
      return;
    }
    const pt = toCanvasPoint(event.clientX, event.clientY);
    if (!pt) return;
    pushUndo();
    drawingRef.current = true;
    lastPointRef.current = pt;
    paintStroke(pt, pt);
    setDirty(true);
  };

  const handleMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    setCursor({ x: event.clientX, y: event.clientY });
    if (panStartRef.current) {
      const dx = event.clientX - panStartRef.current.clientX;
      const dy = event.clientY - panStartRef.current.clientY;
      setPan({ x: panStartRef.current.panX + dx, y: panStartRef.current.panY + dy });
      return;
    }
    if (!drawingRef.current || !lastPointRef.current) return;
    const pt = toCanvasPoint(event.clientX, event.clientY);
    if (!pt) return;
    paintStroke(lastPointRef.current, pt);
    lastPointRef.current = pt;
  };

  const handleMouseUp = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
    panStartRef.current = null;
    setIsPanning(false);
  };

  const handleWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15;
    setZoom((z) => Math.max(0.15, Math.min(6, Number((z * factor).toFixed(2)))));
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    const original = originalDataRef.current;
    const restoreCanvas = restoreCanvasRef.current;
    if (!canvas || !original || saving) return;

    setSaving(true);
    setError(null);
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Could not read edited canvas.');
      const edited = ctx.getImageData(0, 0, canvas.width, canvas.height);

      const updates: { mood: MoodId; file: File }[] = [];
      const editedFile = await canvasToPngFile(
        canvas,
        targetImage.pending?.name ?? targetImage.existing?.file ?? `${outfitId}-${targetMood}.png`,
      );
      updates.push({ mood: targetMood, file: editedFile });

      if (applyAll && restoreCanvas) {
        const w = canvas.width;
        const h = canvas.height;
        const rCtx = restoreCanvas.getContext('2d', { willReadFrequently: true });
        const restoreData = rCtx ? rCtx.getImageData(0, 0, w, h).data : null;
        const origData = original.data;
        const newData = edited.data;

        for (const other of outfitImages) {
          if (!other.mood || other.mood === targetMood) continue;
          const otherBlob = await loadImageBlob(characterId, other);
          if (!otherBlob) continue;
          const url = URL.createObjectURL(otherBlob);
          try {
            const img = await loadHtmlImage(url);
            if (img.naturalWidth !== w || img.naturalHeight !== h) continue;
            const c = document.createElement('canvas');
            c.width = w;
            c.height = h;
            const cCtx = c.getContext('2d', { willReadFrequently: true });
            if (!cCtx) continue;
            cCtx.drawImage(img, 0, 0);
            const target = cCtx.getImageData(0, 0, w, h);
            const td = target.data;

            // Only touch pixels where the user actually changed alpha or RGB.
            const pixelCount = w * h;
            let touched = false;
            for (let i = 0; i < pixelCount; i += 1) {
              const p = i * 4;
              const origA = origData[p + 3]!;
              const newA = newData[p + 3]!;
              if (newA === origA) continue;
              touched = true;
              if (newA < origA) {
                // Erased pixel: copy new lower alpha without altering RGB.
                td[p + 3] = Math.min(td[p + 3]!, newA);
              } else {
                // Restored pixel: copy restored RGB (from base frame or original) + higher alpha.
                const src = restoreData ?? newData;
                td[p] = src[p]!;
                td[p + 1] = src[p + 1]!;
                td[p + 2] = src[p + 2]!;
                td[p + 3] = Math.max(td[p + 3]!, newA);
              }
            }
            if (touched) {
              cCtx.putImageData(target, 0, 0);
              const file = await canvasToPngFile(
                c,
                other.pending?.name ?? other.existing?.file ?? `${outfitId}-${other.mood}.png`,
              );
              updates.push({ mood: other.mood, file });
            }
          } finally {
            URL.revokeObjectURL(url);
          }
        }
      }

      onSave(updates);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
      setSaving(false);
    }
  };

  const bgClass =
    bgMode === 'magenta' ? styles.bgMagenta : bgMode === 'checker' ? styles.bgChecker : styles.bgDark;
  const moodCount = outfitImages.filter((item) => Boolean(item.mood)).length;
  const showCursorRing =
    cursor && !loading && tool !== 'pan' && !isPanning && !spaceDownRef.current;

  return (
    <div className={styles.wrap}>
      <div className={styles.canvasStage}>
        <div className={styles.stageBar}>
          <div className={styles.barGroup}>
            <button
              type="button"
              className={`${styles.bgBtn} ${bgMode === 'dark' ? styles.bgBtnActive : ''}`}
              onClick={() => setBgMode('dark')}
            >
              Dark
            </button>
            <button
              type="button"
              className={`${styles.bgBtn} ${bgMode === 'magenta' ? styles.bgBtnActive : ''}`}
              onClick={() => setBgMode('magenta')}
            >
              Magenta
            </button>
            <button
              type="button"
              className={`${styles.bgBtn} ${bgMode === 'checker' ? styles.bgBtnActive : ''}`}
              onClick={() => setBgMode('checker')}
            >
              Checker
            </button>
          </div>
          <div className={styles.barGroup}>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => setZoom((z) => Math.max(0.15, Number((z / 1.25).toFixed(2))))}
            >
              −
            </button>
            <span className={styles.zoomReadout}>{Math.round(zoom * 100)}%</span>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => setZoom((z) => Math.min(6, Number((z * 1.25).toFixed(2))))}
            >
              +
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => {
                const c = canvasRef.current;
                if (c) fitToViewport(c.width, c.height);
              }}
            >
              Fit
            </button>
            <button
              type="button"
              className={styles.zoomBtn}
              onClick={() => {
                setZoom(1);
                setPan({ x: 0, y: 0 });
              }}
            >
              100%
            </button>
          </div>
        </div>

        <div
          ref={viewportRef}
          className={`${styles.viewport} ${tool === 'pan' ? styles.viewportPan : ''} ${
            isPanning ? styles.viewportPanning : ''
          }`}
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          onMouseLeave={() => {
            handleMouseUp();
            setCursor(null);
          }}
          onWheel={handleWheel}
        >
          {loading && <span className={styles.loadingMsg}>Loading sprite…</span>}
          <div
            className={`${styles.canvasTransform} ${bgClass}`}
            style={{
              display: loading ? 'none' : 'block',
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
            }}
          >
            <canvas ref={canvasRef} className={styles.canvas} />
          </div>
        </div>
      </div>

      {showCursorRing &&
        createPortal(
          <div
            className={`${styles.cursorRing} ${
              tool === 'erase' ? styles.cursorErase : styles.cursorRestore
            }`}
            style={{
              left: cursor.x,
              top: cursor.y,
              width: Math.max(6, brushSize * zoom),
              height: Math.max(6, brushSize * zoom),
            }}
          />,
          document.body,
        )}

      <aside className={styles.sidebar}>
        <div className={styles.section}>
          <span className={styles.sectionLabel}>Tool</span>
          <div className={styles.toolGrid}>
            <button
              type="button"
              className={`${styles.toolBtn} ${tool === 'erase' ? styles.toolEraseActive : ''}`}
              onClick={() => setTool('erase')}
            >
              <span>Erase</span>
              <kbd>E</kbd>
            </button>
            <button
              type="button"
              className={`${styles.toolBtn} ${tool === 'restore' ? styles.toolRestoreActive : ''}`}
              onClick={() => setTool('restore')}
            >
              <span>Restore</span>
              <kbd>R</kbd>
            </button>
            <button
              type="button"
              className={`${styles.toolBtn} ${tool === 'pan' ? styles.toolBtnActive : ''}`}
              onClick={() => setTool('pan')}
            >
              <span>Pan</span>
              <kbd>H</kbd>
            </button>
          </div>
          <div className={`${styles.sourcePill} ${hasBaseFrame ? styles.sourceBase : ''}`}>
            {hasBaseFrame
              ? 'Restore source: un-masked base frame (node 70)'
              : 'Restore source: original sprite (no base frame found)'}
          </div>
        </div>

        <div className={styles.section}>
          <div className={styles.rowBetween}>
            <span className={styles.sectionLabel}>Brush size</span>
            <span>{brushSize}px</span>
          </div>
          <input
            type="range"
            className={styles.slider}
            min={1}
            max={60}
            step={1}
            value={brushSize}
            onChange={(event) => setBrushSize(Number(event.target.value))}
          />
          <div className={styles.historyRow}>
            <button
              type="button"
              aria-pressed={!hardBrush}
              className={`${styles.btnOutline} ${!hardBrush ? styles.tipBtnActive : ''}`}
              onClick={() => setHardBrush(false)}
            >
              Soft
            </button>
            <button
              type="button"
              aria-pressed={hardBrush}
              className={`${styles.btnOutline} ${hardBrush ? styles.tipBtnActive : ''}`}
              onClick={() => setHardBrush(true)}
            >
              Hard
            </button>
          </div>
        </div>

        <div className={styles.section}>
          <span className={styles.sectionLabel}>History</span>
          <div className={styles.historyRow}>
            <button
              type="button"
              className={styles.btnOutline}
              disabled={undoCount === 0}
              title="Undo (Ctrl+Z)"
              onClick={undo}
            >
              Undo
            </button>
            <button
              type="button"
              className={styles.btnOutline}
              disabled={redoCount === 0}
              title="Redo (Ctrl+Y / Ctrl+Shift+Z)"
              onClick={redo}
            >
              Redo
            </button>
          </div>
        </div>

        {moodCount > 1 && (
          <label className={styles.checkRow}>
            <input
              type="checkbox"
              checked={applyAll}
              onChange={(event) => setApplyAll(event.target.checked)}
            />
            <span>
              <strong>Apply to all {moodCount} moods</strong>
              Mirrors your erase &amp; restore strokes across {outfitName} while keeping each
              mood&apos;s face expression intact.
            </span>
          </label>
        )}

        <p className={styles.hint}>
          Scroll to zoom, hold <strong>Space</strong> (or middle-drag) to pan, and use{' '}
          <strong>[</strong> / <strong>]</strong> to resize the brush. Switch to{' '}
          <strong>Magenta</strong> to spot every white sliver immediately.
        </p>

        {error && (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}

        <div className={styles.footer}>
          <button
            type="button"
            className={styles.btnPrimary}
            disabled={loading || saving || !dirty}
            onClick={() => void handleSave()}
          >
            {saving ? 'Saving…' : applyAll && moodCount > 1 ? `Save to ${moodCount} moods` : 'Save edit'}
          </button>
          <button type="button" className={styles.btnOutline} onClick={onCancel}>
            Cancel
          </button>
        </div>
      </aside>
    </div>
  );
}
