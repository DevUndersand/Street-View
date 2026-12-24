import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { platform } from '@/platform';
import {
  deleteCharacterFolder,
  displayCharacterFolder,
  readCharacterImageBlob,
  saveCharacterToFolder,
} from '@/characters/characterRepo';
import {
  BIBLE_LIMITS,
  DEFAULT_OUTFIT_ID,
  MOOD_IDS,
  OUTFIT_NAME_MAX,
  characterOutfits,
  cloneBible,
  createDefaultOutfit,
  createEmptyBible,
  hasErrors,
  isValidCharacterId,
  normalizeBible,
  normalizeOutfits,
  normalizeRenderHeight,
  slugifyCharacterId,
  slugifyOutfitId,
  validateBible,
  type CharacterBible,
  type CharacterOutfit,
  type CharacterRecord,
  type CharacterRenderHeight,
  type MoodId,
} from '@/characters/bible';
import { requestErrorMessage } from '@/ai/modelRequest';
import { requestBible } from '@/characters/bibleRequest';
import {
  characterCardImportSystemPrompt,
  generationSystemPrompt,
} from '@/characters/characterImport';
import {
  CHARACTER_ARCHIVE_MIME,
  characterArchiveBlob,
  exportCharactersToZip,
  importCharactersFromArchive,
} from '@/characters/characterArchive';
import type { ChatMessage } from '@/ai/provider';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { useSettings } from '@/store/settingsStore';
import { Modal } from '@/components/ui/Modal';
import { useCharacters } from '@/store/charactersStore';
import { useUI } from '@/store/uiStore';
import { normalizeHex } from '@/ui/theme';
import { AddCharacterDialog, type CardImportJob } from './AddCharacterDialog';
import { CharacterAvatar } from './CharacterImages';
import { CharacterEditor } from './CharacterEditor';
import type {
  DraftImage,
  EditorEntry,
  ImageSlot,
  PendingImageData,
  SpriteGenerationJob,
  SpriteGenerationRequest,
} from './types';
import styles from './CharactersScreen.module.css';

type Notice = {
  kind: 'ok' | 'error';
  text: string;
  action?: { label: string; run: () => void };
};
type Dialog = { type: 'delete'; key: string } | { type: 'leave' } | null;
/** A model request running in the background (card import or prompt generation). */
type BackgroundJob = { id: string; kind: 'import' | 'generate'; label: string };

/** Auto-dismiss notices (including the pop-down save banner) after 3 seconds. */
const NOTICE_TIMEOUT_MS = 3000;

function entryFromRecord(record: CharacterRecord): EditorEntry {
  return {
    key: record.id,
    id: record.id,
    draftId: record.id,
    isNew: false,
    saved: record,
    draft: cloneBible(record.bible),
    appearanceTags: record.appearanceTags ?? '',
    spriteSeed: record.spriteSeed ?? null,
    spritePoseId: record.spritePoseId ?? null,
    outfits: characterOutfits(record),
    images: record.images.map((image) => ({
      key: image.id,
      kind: image.kind,
      ...(image.mood ? { mood: image.mood } : {}),
      ...(image.outfitId ? { outfitId: image.outfitId } : {}),
      name: image.name,
      existing: image,
    })),
    renderHeight: normalizeRenderHeight(record.renderHeight),
    showErrors: false,
  };
}

/** Manually editable character id: blank is allowed only on a new draft (auto from name). */
function draftIdError(entry: EditorEntry, entries: EditorEntry[]): string | undefined {
  const id = entry.draftId.trim();
  if (!id) return entry.isNew ? undefined : 'ID is required.';
  if (!isValidCharacterId(id)) {
    return 'Use lowercase letters, digits and underscores, starting with a letter (max 48 characters).';
  }
  if (entries.some((other) => other.key !== entry.key && other.draftId.trim() === id)) {
    return 'That character id is already in use.';
  }
  return undefined;
}

/** Saved entries sort by saved name; new drafts stay at the end in creation order. */
function sortEntries(entries: EditorEntry[]): EditorEntry[] {
  return [...entries].sort((a, b) => {
    if (a.isNew !== b.isNew) return a.isNew ? 1 : -1;
    if (a.isNew) return 0;
    const an = a.saved?.bible.name ?? '';
    const bn = b.saved?.bible.name ?? '';
    return an.localeCompare(bn, undefined, { sensitivity: 'base' }) || a.key.localeCompare(b.key);
  });
}

function isEntryDirty(entry: EditorEntry): boolean {
  if (!entry.saved) return true;
  if (entry.draftId.trim() !== entry.saved.id) return true;
  if (JSON.stringify(entry.draft) !== JSON.stringify(entry.saved.bible)) return true;
  const savedHeight = normalizeRenderHeight(entry.saved.renderHeight);
  const workingHeight = normalizeRenderHeight(entry.renderHeight);
  if (savedHeight.scale !== workingHeight.scale || savedHeight.offset !== workingHeight.offset) {
    return true;
  }
  if (entry.appearanceTags !== (entry.saved.appearanceTags ?? '')) return true;
  if (entry.spriteSeed !== (entry.saved.spriteSeed ?? null)) return true;
  if (entry.spritePoseId !== (entry.saved.spritePoseId ?? null)) return true;
  if (JSON.stringify(entry.outfits) !== JSON.stringify(characterOutfits(entry.saved))) {
    return true;
  }
  const savedImages = entry.saved.images;
  if (entry.images.length !== savedImages.length) return true;
  return entry.images.some((image) => {
    if (!image.existing || image.pending) return true;
    const savedImage = savedImages.find((item) => item.id === image.existing!.id);
    return (
      !savedImage ||
      savedImage.kind !== image.kind ||
      savedImage.mood !== image.mood ||
      (savedImage.outfitId ?? undefined) !== (image.outfitId ?? undefined) ||
      savedImage.file !== image.existing.file
    );
  });
}

function isImageFile(file: File): boolean {
  if (file.type) return file.type.startsWith('image/');
  return /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(file.name);
}

/**
 * Characters — the shared character bible library. Master–detail editor with
 * in-memory drafts; each saved character lives in its own real folder on disk:
 * Data/Characters/<id>/character.json + Data/Characters/<id>/images/.
 */
export function CharactersScreen() {
  const fs = platform.characters;
  const setScreen = useUI((s) => s.setScreen);
  const openSettings = useUI((s) => s.openSettings);
  const storeLoad = useCharacters((s) => s.load);

  const [entries, setEntries] = useState<EditorEntry[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [spriteJobs, setSpriteJobs] = useState<SpriteGenerationJob[]>([]);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const spriteJobsRef = useRef<SpriteGenerationJob[]>([]);
  const screenAliveRef = useRef(true);
  const newCounter = useRef(0);
  const pendingCounter = useRef(0);
  const previewUrls = useRef<Set<string>>(new Set());
  const jobCounter = useRef(0);
  const spriteJobCounter = useRef(0);
  const jobControllers = useRef<Map<string, AbortController>>(new Map());
  const jobCancels = useRef<Map<string, () => void>>(new Map());

  const updateSpriteJobs = (
    updater: (previous: SpriteGenerationJob[]) => SpriteGenerationJob[],
  ): void => {
    const next = updater(spriteJobsRef.current);
    spriteJobsRef.current = next;
    setSpriteJobs(next);
  };

  // Cancel background model requests and revoke any pending preview URLs on leaving.
  useEffect(() => {
    screenAliveRef.current = true;
    const controllers = jobControllers.current;
    const urls = previewUrls.current;
    return () => {
      screenAliveRef.current = false;
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      for (const url of urls) URL.revokeObjectURL(url);
      urls.clear();
    };
  }, []);

  // Load the library from the character folders once per visit.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        await storeLoad();
        if (cancelled) return;
        const store = useCharacters.getState();
        const loaded = sortEntries(store.records.map(entryFromRecord));
        setEntries(loaded);
        setSelectedKey(loaded[0]?.key ?? null);
        if (store.error) setNotice({ kind: 'error', text: store.error });
      } catch (caught) {
        if (!cancelled) {
          setNotice({
            kind: 'error',
            text: `Could not open the character library: ${caught instanceof Error ? caught.message : String(caught)}`,
          });
        }
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeLoad]);

  // Keep a valid selection when entries are added, saved (re-keyed) or removed.
  useEffect(() => {
    if (entries.length === 0) {
      if (selectedKey !== null) setSelectedKey(null);
      return;
    }
    if (selectedKey === null || !entries.some((entry) => entry.key === selectedKey)) {
      setSelectedKey(entries[0]?.key ?? null);
    }
  }, [entries, selectedKey]);

  // Notices pop in over the header and disappear on their own after 3 seconds.
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => {
      setNotice((current) => (current === notice ? null : current));
    }, NOTICE_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const selected = useMemo(
    () => entries.find((entry) => entry.key === selectedKey) ?? null,
    [entries, selectedKey],
  );
  const hasDirty = entries.some(isEntryDirty);
  const busy = savingKey !== null || savingAll || duplicating || archiving;

  const makePendingImage = (file: File, slot: ImageSlot): DraftImage => {
    const previewUrl = URL.createObjectURL(file);
    previewUrls.current.add(previewUrl);
    pendingCounter.current += 1;
    const data: PendingImageData = {
      blob: file,
      name: file.name || 'image',
      mime: file.type || 'image/png',
      previewUrl,
    };
    return {
      key: `pending_${pendingCounter.current}`,
      kind: slot.kind,
      ...(slot.kind === 'mood' ? { mood: slot.mood, outfitId: slot.outfitId } : {}),
      name: file.name || 'image',
      pending: data,
    };
  };

  const revokePreviewUrl = (url: string) => {
    URL.revokeObjectURL(url);
    previewUrls.current.delete(url);
  };

  const revokePendingImages = (images: DraftImage[]) => {
    for (const image of images) if (image.pending) revokePreviewUrl(image.pending.previewUrl);
  };

  const openAddDialog = () => {
    setNotice(null);
    setAddDialogOpen(true);
  };

  /**
   * Create a new unsaved draft (blank, imported or generated) and return its key.
   * `select` chooses whether it becomes the active draft (background arrivals
   * keep the player's current selection and editing focus).
   */
  const createDraft = (
    initialBible: CharacterBible,
    pendingFiles: {
      slot: ImageSlot;
      name: string;
      mime: string;
      bytes: ArrayBuffer;
    }[] = [],
    select = true,
    draftId = '',
  ): string => {
    newCounter.current += 1;
    const key = `new_${newCounter.current}`;
    const images = pendingFiles.map((pending) =>
      makePendingImage(
        new File([pending.bytes], pending.name, { type: pending.mime }),
        pending.slot,
      ),
    );
    const entry: EditorEntry = {
      key,
      id: null,
      draftId,
      isNew: true,
      saved: null,
      draft: cloneBible(initialBible),
      appearanceTags: '',
      spriteSeed: null,
      spritePoseId: null,
      outfits: [createDefaultOutfit()],
      images,
      renderHeight: normalizeRenderHeight(undefined),
      showErrors: false,
    };
    setEntries((previous) => [...previous, entry]);
    if (select) setSelectedKey(key);
    return key;
  };

  const handleBlank = () => {
    createDraft(createEmptyBible());
    setAddDialogOpen(false);
    setNotice(null);
  };

  const failNotice = (text: string) => setNotice({ kind: 'error', text });

  const startJob = (
    kind: BackgroundJob['kind'],
    label: string,
    run: (
      connection: NonNullable<ReturnType<typeof activeConnection>>,
      settings: ReturnType<typeof useSettings.getState>['settings'],
      signal: AbortSignal,
    ) => Promise<void>,
  ): (() => void) | null => {
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      failNotice('No story engine is connected. Connect a provider in Settings, then try again.');
      return null;
    }
    jobCounter.current += 1;
    const id = `job_${jobCounter.current}`;
    const controller = new AbortController();
    jobControllers.current.set(id, controller);
    setJobs((previous) => [...previous, { id, kind, label }]);
    setAddDialogOpen(false);
    setNotice(null);
    const cancel = () => {
      const active = jobControllers.current.get(id);
      if (!active) return;
      active.abort();
      jobControllers.current.delete(id);
      jobCancels.current.delete(id);
      setJobs((previous) => previous.filter((job) => job.id !== id));
      setNotice({ kind: 'ok', text: 'Background request cancelled.' });
    };
    jobCancels.current.set(id, cancel);
    void (async () => {
      try {
        await run(connection, settings, controller.signal);
      } catch (caught) {
        if (controller.signal.aborted) return;
        failNotice(requestErrorMessage(caught, 'The request failed.'));
      } finally {
        jobControllers.current.delete(id);
        jobCancels.current.delete(id);
        setJobs((previous) => previous.filter((job) => job.id !== id));
      }
    })();
    return cancel;
  };

  const cancelJob = (id: string) => {
    jobCancels.current.get(id)?.();
  };

  /** Interpret a flattened character card with the model in the background. */
  const handleImportCard = (job: CardImportJob) => {
    const pendingFiles: {
      slot: ImageSlot;
      name: string;
      mime: string;
      bytes: ArrayBuffer;
    }[] = job.portrait
      ? [
          {
            // A card image becomes the character's default neutral mood sprite.
            slot: { kind: 'mood', mood: 'neutral', outfitId: 'default' },
            name: job.portrait.name,
            mime: job.portrait.mime,
            bytes: job.portrait.bytes,
          },
        ]
      : [];
    startJob(
      'import',
      `Interpreting “${job.cardLabel}” card…`,
      async (connection, settings, signal) => {
        const messages: ChatMessage[] = [
          { role: 'system', content: characterCardImportSystemPrompt(settings.nsfw) },
          { role: 'user', content: job.cardText },
        ];
        const bible = await requestBible(connection, settings, messages, signal);
        if (signal.aborted) return;
        const key = createDraft(bible, pendingFiles, false);
        setNotice({
          kind: 'ok',
          text: `Imported “${bible.name}” from the character card — review the draft and Save.`,
          action: { label: 'Review', run: () => setSelectedKey(key) },
        });
      },
    );
  };

  /** Generate a character from a prompt with the model in the background. */
  const handleGenerate = (description: string) => {
    startJob(
      'generate',
      'Generating a character from your prompt…',
      async (connection, settings, signal) => {
        const messages: ChatMessage[] = [
          { role: 'system', content: generationSystemPrompt(settings.nsfw) },
          { role: 'user', content: description },
        ];
        const bible = await requestBible(connection, settings, messages, signal);
        if (signal.aborted) return;
        const key = createDraft(bible, [], false);
        setNotice({
          kind: 'ok',
          text: `Generated “${bible.name}” from your prompt — review the draft and Save.`,
          action: { label: 'Review', run: () => setSelectedKey(key) },
        });
      },
    );
  };

  const openSelectedFolder = async () => {
    const entry = entriesRef.current.find((item) => item.key === selectedKey);
    if (!entry?.id || !entry.saved) return;
    try {
      if (!fs.openFolder) {
        throw new Error(
          'Opening the folder is only available while the app runs with the local folder server (npm run dev or preview).',
        );
      }
      await fs.openFolder(entry.id);
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: caught instanceof Error ? caught.message : 'Could not open the folder.',
      });
    }
  };

  /** Set (or replace) the image for one slot: an outfit mood sprite or the home background. */
  const addImages = (key: string, files: File[], slot: ImageSlot) => {
    const accepted = files.filter(isImageFile).slice(0, 1);
    if (accepted.length === 0) {
      setNotice({
        kind: 'error',
        text: 'Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).',
      });
      return;
    }
    const inSlot = (image: DraftImage): boolean =>
      image.kind === slot.kind &&
      (slot.kind !== 'mood' ||
        (image.mood === slot.mood && (image.outfitId ?? DEFAULT_OUTFIT_ID) === slot.outfitId));
    const target = entriesRef.current.find((entry) => entry.key === key);
    const previous = target?.images.find(inSlot);
    if (previous?.pending) revokePreviewUrl(previous.pending.previewUrl);
    const added = makePendingImage(accepted[0]!, slot);
    setEntries((entries) =>
      entries.map((entry) =>
        entry.key === key
          ? { ...entry, images: [...entry.images.filter((image) => !inSlot(image)), added] }
          : entry,
      ),
    );
    setNotice(null);
  };

  const removeImage = (key: string, imageKey: string) => {
    const entry = entriesRef.current.find((item) => item.key === key);
    const target = entry?.images.find((image) => image.key === imageKey);
    if (target?.pending) revokePreviewUrl(target.pending.previewUrl);
    setEntries((previous) =>
      previous.map((item) =>
        item.key === key
          ? { ...item, images: item.images.filter((image) => image.key !== imageKey) }
          : item,
      ),
    );
    setNotice(null);
  };

  const changeBible = (
    key: string,
    updater: (draft: EditorEntry['draft']) => EditorEntry['draft'],
  ) => {
    setEntries((previous) =>
      previous.map((entry) =>
        entry.key === key ? { ...entry, draft: updater(entry.draft) } : entry,
      ),
    );
    setNotice(null);
  };

  const changeRenderHeight = (key: string, next: CharacterRenderHeight) => {
    setEntries((previous) =>
      previous.map((entry) =>
        entry.key === key ? { ...entry, renderHeight: normalizeRenderHeight(next) } : entry,
      ),
    );
    setNotice(null);
  };

  const changeAppearanceTags = (key: string, appearanceTags: string) => {
    setEntries((previous) =>
      previous.map((entry) => (entry.key === key ? { ...entry, appearanceTags } : entry)),
    );
    setNotice(null);
  };

  const changeSpriteSeed = (key: string, spriteSeed: number | null) => {
    setEntries((previous) =>
      previous.map((entry) => (entry.key === key ? { ...entry, spriteSeed } : entry)),
    );
    setNotice(null);
  };

  const changeSpritePoseId = (key: string, spritePoseId: string | null) => {
    setEntries((previous) =>
      previous.map((entry) => (entry.key === key ? { ...entry, spritePoseId } : entry)),
    );
    setNotice(null);
  };

  const changeOutfitField = (
    key: string,
    outfitId: string,
    patch: Partial<Pick<CharacterOutfit, 'description' | 'tags'>>,
  ) => {
    setEntries((previous) =>
      previous.map((entry) =>
        entry.key === key
          ? {
              ...entry,
              outfits: entry.outfits.map((outfit) =>
                outfit.id === outfitId ? { ...outfit, ...patch } : outfit,
              ),
            }
          : entry,
      ),
    );
    setNotice(null);
  };

  const addOutfit = (key: string): string | null => {
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry) return null;
    const taken = new Set(entry.outfits.map((outfit) => outfit.id));
    let n = entry.outfits.length + 1;
    while (taken.has(slugifyOutfitId(`Outfit ${n}`, taken))) n += 1;
    const baseName = `Outfit ${n}`;
    const id = slugifyOutfitId(baseName, taken);
    const outfit: CharacterOutfit = { id, name: baseName.slice(0, OUTFIT_NAME_MAX) };
    setEntries((previous) =>
      previous.map((item) =>
        item.key === key ? { ...item, outfits: [...item.outfits, outfit] } : item,
      ),
    );
    setNotice(null);
    return id;
  };

  const renameOutfit = (key: string, outfitId: string, name: string) => {
    setEntries((previous) =>
      previous.map((entry) =>
        entry.key === key
          ? {
              ...entry,
              outfits: entry.outfits.map((outfit) =>
                outfit.id === outfitId
                  ? { ...outfit, name: name.slice(0, OUTFIT_NAME_MAX) }
                  : outfit,
              ),
            }
          : entry,
      ),
    );
    setNotice(null);
  };

  const removeOutfit = (key: string, outfitId: string) => {
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry || entry.outfits.length <= 1) return;
    const removedImages = entry.images.filter(
      (image) => image.kind === 'mood' && (image.outfitId ?? DEFAULT_OUTFIT_ID) === outfitId,
    );
    revokePendingImages(removedImages);
    setEntries((previous) =>
      previous.map((item) =>
        item.key === key
          ? {
              ...item,
              outfits: item.outfits.filter((outfit) => outfit.id !== outfitId),
              images: item.images.filter(
                (image) =>
                  !(image.kind === 'mood' && (image.outfitId ?? DEFAULT_OUTFIT_ID) === outfitId),
              ),
            }
          : item,
      ),
    );
    setNotice(null);
  };

  const changeDraftId = (key: string, draftId: string) => {
    setEntries((previous) =>
      previous.map((entry) => (entry.key === key ? { ...entry, draftId } : entry)),
    );
    setNotice(null);
  };

  const saveEntry = async (key: string, override?: EditorEntry): Promise<string | null> => {
    const entry = override ?? entriesRef.current.find((item) => item.key === key);
    if (!entry) return null;

    const errors = validateBible(entry.draft);
    const idProblem = draftIdError(entry, entriesRef.current);
    if (hasErrors(errors) || idProblem) {
      setEntries((previous) =>
        previous.map((item) => (item.key === key ? { ...item, showErrors: true } : item)),
      );
      setSelectedKey(key);
      setNotice({ kind: 'error', text: 'Fix the highlighted fields before saving.' });
      return null;
    }

    setSavingKey(key);
    try {
      const bible = normalizeBible(entry.draft);
      const takenIds = new Set<string>();
      for (const item of entriesRef.current) {
        if (item.key === key) continue;
        const otherId = item.draftId.trim();
        if (otherId) takenIds.add(otherId);
        if (item.id) takenIds.add(item.id);
      }
      for (const record of useCharacters.getState().records) takenIds.add(record.id);
      const requestedId = entry.draftId.trim();
      const id = requestedId || slugifyCharacterId(bible.name, takenIds);
      const previousId = entry.id;

      const keptImages = entry.images
        .filter((image) => image.existing && !image.pending)
        .map((image) => ({ ...image.existing! }));
      const pendingImages = entry.images
        .filter((image) => image.pending)
        .map((image) => ({
          kind: image.kind,
          ...(image.kind === 'mood' && image.mood ? { mood: image.mood } : {}),
          ...(image.kind === 'mood' && image.outfitId ? { outfitId: image.outfitId } : {}),
          name: image.pending!.name,
          mime: image.pending!.mime,
          blob: image.pending!.blob,
        }));

      const saved = await saveCharacterToFolder(fs, {
        id,
        bible,
        appearanceTags: entry.appearanceTags,
        ...(entry.spriteSeed !== null ? { spriteSeed: entry.spriteSeed } : {}),
        ...(entry.spritePoseId !== null ? { spritePoseId: entry.spritePoseId } : {}),
        outfits: normalizeOutfits(entry.outfits),
        keptImages,
        pendingImages,
        renderHeight: entry.renderHeight,
      });

      if (previousId && previousId !== id) {
        await deleteCharacterFolder(fs, previousId).catch(() => undefined);
        useCharacters.getState().remove(previousId);
      }

      revokePendingImages(entry.images);
      const savedEntry: EditorEntry = {
        key: id,
        id,
        draftId: id,
        isNew: false,
        saved,
        draft: cloneBible(saved.bible),
        appearanceTags: saved.appearanceTags ?? '',
        spriteSeed: saved.spriteSeed ?? null,
        spritePoseId: saved.spritePoseId ?? null,
        outfits: characterOutfits(saved),
        images: saved.images.map((image) => ({
          key: image.id,
          kind: image.kind,
          ...(image.mood ? { mood: image.mood } : {}),
          ...(image.outfitId ? { outfitId: image.outfitId } : {}),
          name: image.name,
          existing: image,
        })),
        renderHeight: normalizeRenderHeight(saved.renderHeight),
        showErrors: false,
      };
      setEntries((previous) =>
        sortEntries(previous.map((item) => (item.key === key ? savedEntry : item))),
      );
      setSelectedKey((previous) => (previous === key ? id : previous));
      updateSpriteJobs((previous) =>
        previous.map((job) => (job.entryKey === key ? { ...job, entryKey: id } : job)),
      );
      useCharacters.getState().upsert(saved);
      setNotice({
        kind: 'ok',
        text: `${entry.draft.name.trim() || 'Untitled character'} Saved`,
      });
      return id;
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not save the character: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
      return null;
    } finally {
      setSavingKey(null);
    }
  };

  const applyGeneratedSprites = async (
    key: string,
    outfitId: string,
    sprites: { mood: MoodId; file: File }[],
    seed: number,
    poseId: string,
    fallbackKey?: string,
  ): Promise<string | null> => {
    const entry =
      entriesRef.current.find((item) => item.key === key) ??
      (fallbackKey ? entriesRef.current.find((item) => item.key === fallbackKey) : undefined);
    if (!entry || sprites.length === 0) return null;
    const entryKey = entry.key;
    const generated = sprites.map(({ mood, file }) =>
      makePendingImage(file, { kind: 'mood', mood, outfitId }),
    );
    const generatedMoods = new Set(sprites.map((sprite) => sprite.mood));
    const replaced = entry.images.filter(
      (image) =>
        image.kind === 'mood' &&
        (image.outfitId ?? DEFAULT_OUTFIT_ID) === outfitId &&
        image.mood !== undefined &&
        generatedMoods.has(image.mood),
    );
    for (const image of replaced) {
      if (image.pending) revokePreviewUrl(image.pending.previewUrl);
    }
    const replacedKeys = new Set(replaced.map((image) => image.key));
    const nextEntry: EditorEntry = {
      ...entry,
      spriteSeed: seed,
      spritePoseId: poseId,
      images: [...entry.images.filter((image) => !replacedKeys.has(image.key)), ...generated],
    };
    setEntries((previous) => previous.map((item) => (item.key === entryKey ? nextEntry : item)));
    const errors = validateBible(nextEntry.draft);
    const idProblem = draftIdError(nextEntry, entriesRef.current);
    if (hasErrors(errors) || idProblem) {
      setNotice({
        kind: 'ok',
        text: 'Generated sprites were added to the draft. Fill required fields, then Save character.',
      });
      return entryKey;
    }
    return (await saveEntry(entryKey, nextEntry)) ?? entryKey;
  };

  const startSpriteGeneration = (key: string, request: SpriteGenerationRequest): void => {
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry) return;
    spriteJobCounter.current += 1;
    const jobId = `sprites_${spriteJobCounter.current}`;
    const characterName = entry.draft.name.trim() || 'Character';
    const job: SpriteGenerationJob = {
      id: jobId,
      entryKey: key,
      characterName,
      outfitId: request.outfitId,
      outfitName: request.outfitName,
      poseId: request.poseId,
      status: 'running',
      seed: request.seed,
      error: null,
    };
    updateSpriteJobs((previous) => [...previous.slice(-19), job]);
    void (async () => {
      try {
        const result = await platform.comfyui.generateSprites({
          baseUrl: request.baseUrl,
          characterId: request.characterId,
          appearanceTags: request.appearanceTags.trim(),
          outfitId: request.outfitId,
          outfitName: request.outfitName,
          outfitTags: request.outfitTags.trim(),
          poseId: request.poseId,
          ...(request.seed !== null ? { seed: request.seed } : {}),
        });
        if (!screenAliveRef.current) return;
        const files: { mood: MoodId; file: File }[] = [];
        for (const mood of MOOD_IDS) {
          const blob = result.sprites[mood];
          if (!blob) continue;
          files.push({
            mood,
            file: new File([blob], `${request.outfitId}-${mood}.png`, {
              type: blob.type || 'image/png',
            }),
          });
        }
        if (files.length === 0) throw new Error('ComfyUI did not return any sprite images.');
        // Track the character's current key: saving or renaming it while the job
        // runs re-keys the entry, and the sprites must still land on that entry.
        const currentKey = spriteJobsRef.current.find((item) => item.id === jobId)?.entryKey ?? key;
        const finalKey = await applyGeneratedSprites(
          currentKey,
          request.outfitId,
          files,
          result.seed,
          request.poseId,
          key,
        );
        if (!screenAliveRef.current) return;
        if (!finalKey) throw new Error('The character was removed before generation finished.');
        updateSpriteJobs((previous) =>
          previous.map((item) =>
            item.id === jobId
              ? { ...item, entryKey: finalKey, status: 'done', seed: result.seed, error: null }
              : item,
          ),
        );
        setNotice({
          kind: 'ok',
          text: `Generated ${files.length} sprites for ${characterName} — ${request.outfitName}.`,
        });
      } catch (caught) {
        if (!screenAliveRef.current) return;
        const message = caught instanceof Error ? caught.message : String(caught);
        updateSpriteJobs((previous) =>
          previous.map((item) =>
            item.id === jobId ? { ...item, status: 'error', error: message } : item,
          ),
        );
        setNotice({
          kind: 'error',
          text: `Sprite generation failed for ${characterName}: ${message}`,
        });
      }
    })();
  };

  const saveAll = async () => {
    const dirtyEntries = entriesRef.current.filter(isEntryDirty);
    if (dirtyEntries.length === 0) return;
    const invalid = dirtyEntries.filter(
      (entry) =>
        hasErrors(validateBible(entry.draft)) || Boolean(draftIdError(entry, entriesRef.current)),
    );
    if (invalid.length > 0) {
      const invalidKeys = new Set(invalid.map((entry) => entry.key));
      setEntries((previous) =>
        previous.map((entry) =>
          invalidKeys.has(entry.key) ? { ...entry, showErrors: true } : entry,
        ),
      );
      setSelectedKey(invalid[0]!.key);
      setNotice({ kind: 'error', text: 'Fix the highlighted fields before saving.' });
      return;
    }
    setSavingAll(true);
    let savedCount = 0;
    try {
      for (const entry of dirtyEntries) {
        if (await saveEntry(entry.key)) savedCount += 1;
      }
    } finally {
      setSavingAll(false);
    }
    if (savedCount > 0) {
      setNotice({
        kind: 'ok',
        text: `Saved ${savedCount} character${savedCount === 1 ? '' : 's'} to Data/Characters/.`,
      });
    }
  };

  const revertEntry = (key: string) => {
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry || savingKey === key) return;
    revokePendingImages(entry.images);
    if (!entry.saved) {
      const list = entriesRef.current;
      const index = list.findIndex((item) => item.key === key);
      const neighbor = list[index + 1] ?? list[index - 1] ?? null;
      setEntries(list.filter((item) => item.key !== key));
      setSelectedKey((previous) => (previous === key ? (neighbor?.key ?? null) : previous));
      setNotice({ kind: 'ok', text: 'Draft discarded.' });
      return;
    }
    const restored = entryFromRecord(entry.saved);
    setEntries((previous) => previous.map((item) => (item.key === key ? restored : item)));
    setNotice({ kind: 'ok', text: 'Reverted to the last saved version.' });
  };

  const duplicateSelected = async () => {
    const source = entriesRef.current.find((item) => item.key === selectedKey);
    if (!source || duplicating) return;
    setDuplicating(true);
    try {
      const draft = cloneBible(source.draft);
      const trimmed = draft.name.trim();
      if (trimmed) {
        const copy = `${trimmed} (copy)`;
        draft.name = copy.length <= BIBLE_LIMITS.name ? copy : trimmed.slice(0, BIBLE_LIMITS.name);
      }
      const copiedImages: DraftImage[] = [];
      for (const image of source.images) {
        let blob: Blob | null = null;
        let name = image.name;
        const mime = image.pending?.mime ?? image.existing?.mime ?? 'image/png';
        if (image.pending) {
          blob = image.pending.blob;
          name = image.pending.name;
        } else if (image.existing && source.id) {
          blob = await readCharacterImageBlob(fs, source.id, image.existing.file);
        }
        if (!blob) continue;
        const previewUrl = URL.createObjectURL(blob);
        previewUrls.current.add(previewUrl);
        pendingCounter.current += 1;
        copiedImages.push({
          key: `pending_${pendingCounter.current}`,
          kind: image.kind,
          ...(image.mood ? { mood: image.mood } : {}),
          ...(image.outfitId ? { outfitId: image.outfitId } : {}),
          name,
          pending: { blob, name, mime, previewUrl },
        });
      }
      newCounter.current += 1;
      const key = `new_${newCounter.current}`;
      const copyEntry: EditorEntry = {
        key,
        id: null,
        draftId: '',
        isNew: true,
        saved: null,
        draft,
        appearanceTags: source.appearanceTags,
        spriteSeed: source.spriteSeed,
        spritePoseId: source.spritePoseId,
        outfits: normalizeOutfits(source.outfits),
        images: copiedImages,
        renderHeight: normalizeRenderHeight(source.renderHeight),
        showErrors: false,
      };
      setEntries((previous) => [...previous, copyEntry]);
      setSelectedKey(key);
      setNotice(null);
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not duplicate the character: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setDuplicating(false);
    }
  };

  const confirmDialog = async () => {
    if (!dialog) return;
    if (dialog.type === 'leave') {
      setDialog(null);
      for (const controller of jobControllers.current.values()) controller.abort();
      jobControllers.current.clear();
      jobCancels.current.clear();
      setJobs([]);
      setScreen('mainMenu');
      return;
    }
    const key = dialog.key;
    setDialog(null);
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry) return;
    const list = entriesRef.current;
    const index = list.findIndex((item) => item.key === key);
    const neighbor = list[index + 1] ?? list[index - 1] ?? null;

    if (!entry.saved || !entry.id) {
      revokePendingImages(entry.images);
      setEntries(list.filter((item) => item.key !== key));
      setSelectedKey((previous) => (previous === key ? (neighbor?.key ?? null) : previous));
      setNotice({ kind: 'ok', text: 'Draft discarded.' });
      return;
    }

    setSavingKey(key);
    try {
      await deleteCharacterFolder(fs, entry.id);
      revokePendingImages(entry.images);
      setEntries(list.filter((item) => item.key !== key));
      setSelectedKey((previous) => (previous === key ? (neighbor?.key ?? null) : previous));
      useCharacters.getState().remove(entry.id);
      setNotice({
        kind: 'ok',
        text: `Deleted ${entry.draft.name.trim() || 'Untitled character'}.`,
      });
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not delete the folder: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setSavingKey(null);
    }
  };

  const characterName = (entry: EditorEntry) => entry.draft.name.trim() || 'Untitled character';

  const handleImportArchive = async () => {
    if (busy) return;
    let pickedFiles: Awaited<ReturnType<typeof platform.files.pickFiles>> = [];
    try {
      pickedFiles = await platform.files.pickFiles({
        description: 'Character .zip archives',
        extensions: ['zip'],
        mimeTypes: [CHARACTER_ARCHIVE_MIME],
      });
    } catch (caught) {
      failNotice(
        `Could not open the archive picker: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
      return;
    }
    if (pickedFiles.length === 0) return;

    setArchiving(true);
    try {
      const takenIds = new Set<string>();
      for (const entry of entriesRef.current) {
        if (entry.id) takenIds.add(entry.id);
        const draftId = entry.draftId.trim();
        if (draftId) takenIds.add(draftId);
      }
      for (const record of useCharacters.getState().records) takenIds.add(record.id);

      const importedEntries: EditorEntry[] = [];
      const importedRecords: CharacterRecord[] = [];
      const failures: string[] = [];
      let skippedTotal = 0;
      for (const picked of pickedFiles) {
        try {
          const result = await importCharactersFromArchive(fs, picked.bytes, takenIds);
          for (const record of result.records) {
            takenIds.add(record.id);
            importedRecords.push(record);
            importedEntries.push(entryFromRecord(record));
          }
          skippedTotal += result.skipped;
        } catch (caught) {
          failures.push(
            `Could not import ${picked.name}: ${caught instanceof Error ? caught.message : String(caught)}`,
          );
        }
      }

      if (importedEntries.length > 0) {
        setEntries((previous) => sortEntries([...previous, ...importedEntries]));
        setSelectedKey(importedEntries[0]!.key);
        const byId = new Map(
          useCharacters.getState().records.map((record) => [record.id, record] as const),
        );
        for (const record of importedRecords) byId.set(record.id, record);
        useCharacters.getState().setRecords([...byId.values()]);
      }

      const count = importedRecords.length;
      const successCount = pickedFiles.length - failures.length;
      const skippedText =
        skippedTotal > 0
          ? ` (${skippedTotal} unusable ${skippedTotal === 1 ? 'entry' : 'entries'} skipped)`
          : '';
      if (failures.length === 0) {
        const fromText =
          pickedFiles.length === 1 ? pickedFiles[0]!.name : `${pickedFiles.length} archives`;
        setNotice({
          kind: 'ok',
          text: `Imported ${count} character${count === 1 ? '' : 's'} from ${fromText}${skippedText}.`,
        });
      } else {
        const summary =
          count > 0 && successCount > 0
            ? `Imported ${count} character${count === 1 ? '' : 's'} from ${successCount} of ${pickedFiles.length} archives${skippedText}. `
            : '';
        failNotice(`${summary}${failures.join(' ')}`);
      }
    } finally {
      setArchiving(false);
    }
  };

  const exportEntryArchive = async (key: string) => {
    if (busy) return;
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry?.id || !entry.saved) return;
    setArchiving(true);
    try {
      const bytes = await exportCharactersToZip(fs, [entry.id]);
      const fileName = `${entry.id}.zip`;
      platform.files.saveFile(fileName, characterArchiveBlob(bytes), CHARACTER_ARCHIVE_MIME);
      setNotice({ kind: 'ok', text: `Exported ${characterName(entry)} to ${fileName}.` });
    } catch (caught) {
      failNotice(
        `Could not export the character: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
    } finally {
      setArchiving(false);
    }
  };

  const runningSpriteJobs = spriteJobs.filter((job) => job.status === 'running');
  const activeSpriteJob = runningSpriteJobs[0] ?? null;
  const activeImportJob = jobs[0] ?? null;

  const goBack = () => {
    if (entriesRef.current.some(isEntryDirty) || jobs.length > 0 || runningSpriteJobs.length > 0) {
      setDialog({ type: 'leave' });
    } else {
      setScreen('mainMenu');
    }
  };

  const dialogTarget =
    dialog?.type === 'delete' ? (entries.find((entry) => entry.key === dialog.key) ?? null) : null;
  const deleteDialogSaved = !!dialogTarget?.id;
  const deleteDialogLabel = dialogTarget?.draft.name.trim() || 'this character';
  const dirtyCount = entries.filter(isEntryDirty).length;
  const selectedAccent = selected
    ? (normalizeHex(selected.draft.accentColor) ?? undefined)
    : undefined;

  return (
    <main
      className={styles.screen}
      aria-label="Characters"
      style={selectedAccent ? ({ '--char-accent': selectedAccent } as CSSProperties) : undefined}
    >
      <div className={styles.stageGlow} aria-hidden="true" />
      <div className={styles.speedlines} aria-hidden="true" />

      <header className={styles.topBar}>
        <div className={styles.topLeft}>
          <button type="button" className={styles.backBtn} onClick={goBack}>
            <span className={styles.unskew}>
              <span aria-hidden="true">←</span> Main Menu
            </span>
          </button>
          <div className={styles.rosterEmblem}>
            <span className={styles.emblemCode} aria-hidden="true">
              ROSTER // {String(entries.length).padStart(2, '0')}
            </span>
            <div className={styles.emblemWing}>
              <h1 className={styles.pageTitle}>Characters</h1>
            </div>
          </div>
          {hasDirty && (
            <span className={styles.dirtyPulse} aria-hidden="true">
              <span className={styles.dirtyPip} />
              <span>{dirtyCount} UNSAVED</span>
            </span>
          )}
        </div>
        <div className={styles.topCenter}>
          {(activeImportJob || activeSpriteJob) && (
            <div
              className={styles.topJob}
              role="status"
              aria-live="polite"
              aria-label="Background work"
            >
              <span className={styles.jobSpinner} aria-hidden="true" />
              <span className={styles.jobLabel}>
                {activeImportJob
                  ? activeImportJob.label
                  : `Generating sprites for ${activeSpriteJob!.characterName} — ${activeSpriteJob!.outfitName}…`}
              </span>
              {activeImportJob && (
                <button
                  type="button"
                  className={styles.jobCancel}
                  onClick={() => cancelJob(activeImportJob.id)}
                >
                  Cancel
                </button>
              )}
            </div>
          )}
        </div>
        <div className={styles.topActions}>
          <button
            type="button"
            className={styles.btnOutline}
            onClick={openSettings}
            title="Open Settings"
          >
            <span className={styles.unskew}>Settings</span>
          </button>
          <button type="button" className={styles.btnOutline} onClick={openAddDialog}>
            <span className={styles.unskew}>+ Add character</span>
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void saveAll()}
            disabled={!hasDirty || busy}
          >
            <span className={styles.unskew}>{savingAll ? 'Saving…' : 'Save all'}</span>
          </button>
        </div>
      </header>

      {notice && (
        <div
          className={`${styles.notice} ${notice.kind === 'error' ? styles.noticeError : ''}`}
          role={notice.kind === 'error' ? 'alert' : 'status'}
        >
          <span className={styles.noticeText}>{notice.text}</span>
          <span className={styles.noticeActions}>
            {notice.action && (
              <button
                type="button"
                className={styles.noticeAction}
                onClick={() => {
                  const action = notice.action;
                  setNotice(null);
                  action?.run();
                }}
              >
                {notice.action.label}
              </button>
            )}
            <button
              type="button"
              className={styles.noticeClose}
              aria-label="Dismiss message"
              onClick={() => setNotice(null)}
            >
              ×
            </button>
          </span>
        </div>
      )}

      <div className={styles.stageViewport}>
        <section className={styles.editorPane} aria-label="Character editor">
          {selected ? (
            <CharacterEditor
              entry={selected}
              errors={validateBible(selected.draft)}
              showErrors={selected.showErrors}
              dirty={isEntryDirty(selected)}
              saving={savingKey === selected.key}
              duplicating={duplicating}
              onChangeBible={(updater) => changeBible(selected.key, updater)}
              onChangeAppearanceTags={(value) => changeAppearanceTags(selected.key, value)}
              onChangeSpriteSeed={(seed) => changeSpriteSeed(selected.key, seed)}
              onChangeSpritePoseId={(poseId) => changeSpritePoseId(selected.key, poseId)}
              onAddImages={(files, slot) => addImages(selected.key, files, slot)}
              onRemoveImage={(imageKey) => removeImage(selected.key, imageKey)}
              onAddOutfit={() => addOutfit(selected.key)}
              onRenameOutfit={(outfitId, name) => renameOutfit(selected.key, outfitId, name)}
              onRemoveOutfit={(outfitId) => removeOutfit(selected.key, outfitId)}
              onChangeOutfitDescription={(outfitId, value) =>
                changeOutfitField(selected.key, outfitId, { description: value })
              }
              onChangeOutfitTags={(outfitId, value) =>
                changeOutfitField(selected.key, outfitId, { tags: value })
              }
              spriteJobs={spriteJobs.filter((job) => job.entryKey === selected.key)}
              onStartSpriteGeneration={(request) => startSpriteGeneration(selected.key, request)}
              onChangeRenderHeight={(next) => changeRenderHeight(selected.key, next)}
              onSave={() => void saveEntry(selected.key)}
              onDuplicate={() => void duplicateSelected()}
              onOpenFolder={() => void openSelectedFolder()}
              onExport={() => void exportEntryArchive(selected.key)}
              onRevert={() => revertEntry(selected.key)}
              onDelete={() => setDialog({ type: 'delete', key: selected.key })}
              exporting={archiving}
              draftId={selected.draftId}
              idError={draftIdError(selected, entries)}
              onChangeId={(value) => changeDraftId(selected.key, value)}
            />
          ) : (
            <div className={styles.placeholder}>
              {ready ? (
                <>
                  <div className={styles.placeholderSlash} aria-hidden="true" />
                  <div className={styles.placeholderWatermark} aria-hidden="true">
                    00 // CAST
                  </div>
                  <p className={styles.placeholderTitle}>No characters yet</p>
                  <p className={styles.placeholderText}>
                    Add a character to the shared library. Each character is saved as a real folder:{' '}
                    <code>Data/Characters/&lt;id&gt;/character.json</code> and{' '}
                    <code>Data/Characters/&lt;id&gt;/images/</code>.
                  </p>
                  <button type="button" className={styles.btnPrimary} onClick={openAddDialog}>
                    <span className={styles.unskew}>+ Add character</span>
                  </button>
                </>
              ) : (
                <p className={styles.placeholderText}>Loading characters…</p>
              )}
            </div>
          )}
        </section>

        <aside className={styles.rosterDock} aria-label="Character library">
          <div className={styles.rosterRailHead}>
            <span className={styles.listKicker} aria-hidden="true">
              CAST
            </span>
            <span className={styles.listTitle}>Library</span>
            <span className={styles.listCount}>{String(entries.length).padStart(2, '0')}</span>
          </div>
          {entries.length === 0 ? (
            <p className={styles.listEmpty}>{ready ? 'No characters yet.' : 'Loading…'}</p>
          ) : (
            <div className={styles.rosterTrack} role="listbox" aria-label="Characters">
              {entries.map((entry, index) => {
                const active = selected?.key === entry.key;
                const dirty = isEntryDirty(entry);
                const charAccent = normalizeHex(entry.draft.accentColor) ?? undefined;
                return (
                  <button
                    key={entry.key}
                    type="button"
                    role="option"
                    aria-selected={active}
                    className={`${styles.rosterCard} ${active ? styles.rosterCardActive : ''}`}
                    style={
                      charAccent ? ({ '--char-accent': charAccent } as CSSProperties) : undefined
                    }
                    onClick={() => {
                      setSelectedKey(entry.key);
                      setNotice(null);
                    }}
                  >
                    <span className={styles.rosterCardInner}>
                      <CharacterAvatar entry={entry} />
                      <span className={styles.itemText}>
                        <span className={styles.rosterTopLine}>
                          <span className={styles.itemIndex} aria-hidden="true">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span className={styles.itemName}>
                            {entry.draft.name.trim() || 'Untitled character'}
                          </span>
                        </span>
                        <span className={styles.itemSub}>
                          <span
                            className={styles.itemDot}
                            style={{ background: entry.draft.accentColor }}
                            aria-hidden="true"
                          />
                          <span
                            className={styles.itemSubText}
                            title={entry.draft.bio.trim() || undefined}
                          >
                            {entry.draft.bio.trim() ||
                              (entry.isNew ? 'New — not saved' : 'No bio yet')}
                          </span>
                        </span>
                      </span>
                      {dirty && (
                        <span className={styles.itemFlag}>
                          <span>{entry.isNew ? 'New' : 'Unsaved'}</span>
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </aside>
      </div>

      {addDialogOpen && (
        <AddCharacterDialog
          onClose={() => setAddDialogOpen(false)}
          onBlank={handleBlank}
          onImportCard={handleImportCard}
          onGenerate={handleGenerate}
          onImport={() => {
            setAddDialogOpen(false);
            void handleImportArchive();
          }}
        />
      )}

      {dialog?.type === 'delete' && dialogTarget && (
        <Modal
          labelledBy="char-dialog-title"
          onClose={() => setDialog(null)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="char-dialog-title" className={styles.dialogTitle}>
                {deleteDialogSaved ? 'Delete character?' : 'Discard draft?'}
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={() => setDialog(null)}>
                <span className={styles.unskew}>Cancel</span>
              </button>
              <button
                type="button"
                className={styles.btnDangerSolid}
                onClick={() => void confirmDialog()}
              >
                <span className={styles.unskew}>
                  {deleteDialogSaved ? 'Delete character' : 'Discard draft'}
                </span>
              </button>
            </div>
          }
        >
          {deleteDialogSaved ? (
            <p className={styles.dialogText}>
              This permanently deletes <strong>{deleteDialogLabel}</strong> and the whole folder{' '}
              <code>{displayCharacterFolder(dialogTarget.id ?? '')}</code> —{' '}
              <code>character.json</code> and every image in <code>images/</code>.
            </p>
          ) : (
            <p className={styles.dialogText}>
              Discard the unsaved draft for <strong>{deleteDialogLabel}</strong>? No folder has been
              created yet.
            </p>
          )}
        </Modal>
      )}

      {dialog?.type === 'leave' && (
        <Modal
          labelledBy="char-dialog-title"
          onClose={() => setDialog(null)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="char-dialog-title" className={styles.dialogTitle}>
                {dirtyCount > 0
                  ? 'Leave with unsaved changes?'
                  : 'Leave while a request is running?'}
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={() => setDialog(null)}>
                <span className={styles.unskew}>Stay</span>
              </button>
              <button
                type="button"
                className={styles.btnDangerSolid}
                onClick={() => void confirmDialog()}
              >
                <span className={styles.unskew}>
                  {dirtyCount > 0 ? 'Discard & leave' : 'Cancel request & leave'}
                </span>
              </button>
            </div>
          }
        >
          <p className={styles.dialogText}>
            {dirtyCount > 0 && (
              <>
                {dirtyCount} character draft{dirtyCount === 1 ? '' : 's'} with unsaved changes will
                be discarded if you go back to the Main Menu now.
              </>
            )}
            {dirtyCount > 0 && (jobs.length > 0 || runningSpriteJobs.length > 0) && ' '}
            {jobs.length > 0 &&
              `${jobs.length === 1 ? 'A background request is' : `${jobs.length} background requests are`} still running and will be cancelled if you leave.`}
            {jobs.length > 0 && runningSpriteJobs.length > 0 && ' '}
            {runningSpriteJobs.length > 0 &&
              `${runningSpriteJobs.length === 1 ? 'A sprite generation job is' : `${runningSpriteJobs.length} sprite generation jobs are`} still running and will be lost if you leave.`}
          </p>
        </Modal>
      )}
    </main>
  );
}
