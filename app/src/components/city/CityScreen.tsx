import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { platform } from '@/platform';
import { requestErrorMessage } from '@/ai/modelRequest';
import type { ChatMessage } from '@/ai/provider';
import { SEASON_IDS, SEASON_LABELS, SEASON_NOTE_MAX } from '@/city/calendarDates';
import {
  CITY_LIMITS,
  PLACE_LIMITS,
  buildCityRecord,
  citySetupOf,
  cloneCitySetup,
  createPlaceDraft,
  draftsFromCity,
  hasCityErrors,
  hasCitySetupErrors,
  hasPlaceErrors,
  isCityDirty,
  isCitySetupDirty,
  isDraftPlaceUnsaved,
  normalizeCityRecord,
  placeToDraft,
  validateCitySetup,
  validatePlaces,
  type CityPlace,
  type CityRecord,
  type CitySetup,
  type CitySetupErrors,
  type PendingPlaceImage,
  type PlaceDraft,
  type PlaceErrors,
  type PlaceImageDraft,
  type TimeOfDayId,
} from '@/city/city';
import { createPendingPlaceImage, isImageFile, readPlaceImageBlob } from '@/city/placeImages';
import {
  PLACE_ARCHIVE_MIME,
  exportPlacesToZip,
  importPlacesFromArchive,
  placeArchiveBlob,
} from '@/city/placeArchive';
import type { PendingPlaceImageWrite } from '@/city/cityRepo';
import { placeGenerationSystemPrompt, placeGenerationUserMessage } from '@/city/placeGeneration';
import { requestPlace } from '@/city/placeRequest';
import { IconPin } from '@/components/icons';
import { Modal } from '@/components/ui/Modal';
import { activeConnection, isConnectionConfigured } from '@/engine/connections';
import { useCity } from '@/store/cityStore';
import { useSettings } from '@/store/settingsStore';
import { useUI } from '@/store/uiStore';
import { normalizeHex, withAlpha } from '@/ui/theme';
import { AddPlaceDialog } from './AddPlaceDialog';
import { PlaceEditor } from './PlaceEditor';
import { PlaceIcon } from './PlaceIcon';
import styles from './CityScreen.module.css';

type Notice = {
  kind: 'ok' | 'error';
  text: string;
  action?: { label: string; run: () => void };
};
type Dialog = { type: 'remove'; key: string } | { type: 'leave' } | null;
/** A model request running in the background (place generation from a prompt). */
type BackgroundJob = { id: string; label: string };
type SavingTarget = 'all' | 'place' | null;

function duplicateNameConflict(draft: PlaceDraft, list: PlaceDraft[]): boolean {
  const name = draft.name.trim().toLowerCase();
  if (!name) return false;
  return list.some((entry) => entry.key !== draft.key && entry.name.trim().toLowerCase() === name);
}

function duplicateIdConflict(draft: PlaceDraft, list: PlaceDraft[]): boolean {
  const id = (draft.id ?? '').trim();
  if (!id) return false;
  return list.some((entry) => entry.key !== draft.key && (entry.id ?? '').trim() === id);
}

const EMPTY_SETUP: CitySetup = {
  cityName: '',
  premise: '',
  styleGuide: '',
  openingInstructions: '',
  seasonNotes: {},
};

/**
 * City & Places — review the default setup and edit the city's place library
 * (destinations only; the apartment is defined per run in the New Game
 * wizard). Master–detail: a scrollable place list on the left and the selected
 * place's details on the right. Edits live in an in-memory draft until saved
 * individually (Save place) or as a whole library (Save all).
 */
export function CityScreen() {
  const setScreen = useUI((s) => s.setScreen);
  const openSettings = useUI((s) => s.openSettings);
  const setLocationAccent = useUI((s) => s.setLocationAccent);
  const storeLoad = useCity((s) => s.load);
  const storeSave = useCity((s) => s.save);

  const [city, setCity] = useState<CityRecord | null>(null);
  const [setupDraft, setSetupDraft] = useState<CitySetup>(EMPTY_SETUP);
  const [entries, setEntries] = useState<PlaceDraft[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [cityOpen, setCityOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [addDialogOpen, setAddDialogOpen] = useState(false);
  const [savingTarget, setSavingTarget] = useState<SavingTarget>(null);
  const [showErrors, setShowErrors] = useState(false);
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [duplicating, setDuplicating] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;
  const selectedKeyRef = useRef(selectedKey);
  selectedKeyRef.current = selectedKey;
  const cityRef = useRef(city);
  cityRef.current = city;
  const newCounter = useRef(0);
  const reservedKeys = useRef<Set<string>>(new Set());
  const jobCounter = useRef(0);
  const jobControllers = useRef<Map<string, AbortController>>(new Map());
  const jobCancels = useRef<Map<string, () => void>>(new Map());
  const pendingImageCounter = useRef(0);
  const previewUrls = useRef<Set<string>>(new Set());

  // Cancel background model requests and revoke pending image previews on leaving.
  useEffect(
    () => () => {
      for (const controller of jobControllers.current.values()) controller.abort();
      jobControllers.current.clear();
      jobCancels.current.clear();
      for (const url of previewUrls.current) URL.revokeObjectURL(url);
      previewUrls.current.clear();
    },
    [],
  );

  // Load the saved city (or the built-in starter city) once per visit.
  useEffect(() => {
    let cancelled = false;
    const applyLoaded = (loaded: CityRecord, error: string | null) => {
      setCity(loaded);
      setSetupDraft(cloneCitySetup(citySetupOf(loaded)));
      const drafts = draftsFromCity(loaded);
      setEntries(drafts);
      setSelectedKey(drafts[0]?.key ?? null);
      if (error) setNotice({ kind: 'error', text: error });
    };
    (async () => {
      try {
        await storeLoad();
        if (cancelled) return;
        const store = useCity.getState();
        applyLoaded(store.city ?? normalizeCityRecord(null), store.error);
      } catch (caught) {
        if (cancelled) return;
        applyLoaded(
          normalizeCityRecord(null),
          `Could not open the city library: ${caught instanceof Error ? caught.message : String(caught)}`,
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storeLoad]);

  // Keep a valid selection when places are added or removed.
  useEffect(() => {
    if (entries.length === 0) {
      if (selectedKey !== null) setSelectedKey(null);
      return;
    }
    if (selectedKey === null || !entries.some((entry) => entry.key === selectedKey)) {
      setSelectedKey(entries[0]?.key ?? null);
    }
  }, [entries, selectedKey]);

  const errors = useMemo(() => validatePlaces(entries), [entries]);
  const setupErrors: CitySetupErrors = useMemo(() => validateCitySetup(setupDraft), [setupDraft]);
  const selected = entries.find((entry) => entry.key === selectedKey) ?? null;

  // The selected place's color is the active location accent while editing the city.
  useEffect(() => {
    setLocationAccent(selected ? selected.color : null);
  }, [selected, setLocationAccent]);
  useEffect(() => () => setLocationAccent(null), [setLocationAccent]);

  const savedById = useMemo(() => {
    const map = new Map<string, CityPlace>();
    for (const place of city?.places ?? []) map.set(place.id, place);
    return map;
  }, [city]);
  const selectedErrors: PlaceErrors = useMemo(() => {
    if (!selected) return {};
    const base = errors.places[selected.key] ?? {};
    let next = base;
    if (!base.name && duplicateNameConflict(selected, entries)) {
      next = { ...next, name: 'Another place already uses this name.' };
    }
    if (!next.id && duplicateIdConflict(selected, entries)) {
      next = { ...next, id: 'This place id is already used by another place.' };
    }
    return next;
  }, [entries, errors, selected]);
  const setupDirty = city ? isCitySetupDirty(city, setupDraft) : false;
  const dirty = city ? isCityDirty(city, entries) || setupDirty : false;
  const selectedDirty = selected
    ? selected.savedId === null || isDraftPlaceUnsaved(savedById.get(selected.savedId), selected)
    : false;
  const saving = savingTarget !== null || archiving;
  const busy = saving || duplicating;
  const setupError = (field: keyof CitySetup): string | undefined =>
    showErrors && field !== 'seasonNotes' ? setupErrors[field] : undefined;
  const updateSetup = (patch: Partial<CitySetup>) => {
    setSetupDraft((previous) => ({ ...previous, ...patch }));
    setNotice(null);
  };

  const nextNewKey = (): string => {
    let key: string;
    do {
      newCounter.current += 1;
      key = `new_${newCounter.current}`;
    } while (
      reservedKeys.current.has(key) ||
      entriesRef.current.some((entry) => entry.key === key)
    );
    reservedKeys.current.add(key);
    return key;
  };

  const openAddDialog = () => {
    if (busy) return;
    setNotice(null);
    setAddDialogOpen(true);
  };

  const handleAddBlankPlace = () => {
    const key = nextNewKey();
    const draft = createPlaceDraft(key);
    setEntries((previous) => [...previous, draft]);
    setSelectedKey(key);
    setAddDialogOpen(false);
    setNotice(null);
    setShowErrors(false);
  };

  const updatePlace = (
    key: string,
    patch: Partial<
      Pick<
        PlaceDraft,
        | 'id'
        | 'name'
        | 'backdrop'
        | 'icon'
        | 'color'
        | 'summary'
        | 'description'
        | 'minorCharacters'
      >
    >,
  ) => {
    setEntries((previous) =>
      previous.map((entry) => (entry.key === key ? { ...entry, ...patch } : entry)),
    );
    setNotice(null);
  };

  const revokePendingImage = (image: PlaceImageDraft): void => {
    if (!image.pending) return;
    URL.revokeObjectURL(image.pending.previewUrl);
    previewUrls.current.delete(image.pending.previewUrl);
  };

  const revokeEntryImages = (entry: PlaceDraft): void => {
    for (const image of entry.images) revokePendingImage(image);
  };

  const revokeDraftImages = (drafts: PlaceDraft[]): void => {
    for (const draft of drafts) revokeEntryImages(draft);
  };

  const toPendingDraft = (time: TimeOfDayId, pending: PendingPlaceImage): PlaceImageDraft => {
    previewUrls.current.add(pending.previewUrl);
    pendingImageCounter.current += 1;
    return {
      key: `pending_${pendingImageCounter.current}`,
      time,
      name: pending.name,
      pending,
    };
  };

  /** Set (or replace) the background image for one time-of-day slot. */
  const addPlaceImage = (key: string, time: TimeOfDayId, file: File) => {
    const entry = entriesRef.current.find((item) => item.key === key);
    if (!entry || saving) return;
    if (!isImageFile(file)) {
      setNotice({
        kind: 'error',
        text: 'Choose an image file (PNG, JPEG, WebP, GIF, SVG or AVIF).',
      });
      return;
    }
    const previous = entry.images.find((image) => image.time === time);
    if (previous) revokePendingImage(previous);
    const pending = createPendingPlaceImage({ name: file.name, type: file.type, blob: file }, time);
    const draft = toPendingDraft(time, pending);
    setEntries((list) =>
      list.map((item) =>
        item.key === key
          ? {
              ...item,
              images: [...item.images.filter((image) => image.time !== time), draft],
            }
          : item,
      ),
    );
    setNotice(null);
  };

  const removePlaceImage = (key: string, imageKey: string) => {
    const entry = entriesRef.current.find((item) => item.key === key);
    const target = entry?.images.find((image) => image.key === imageKey);
    if (target) revokePendingImage(target);
    setEntries((list) =>
      list.map((item) =>
        item.key === key
          ? { ...item, images: item.images.filter((image) => image.key !== imageKey) }
          : item,
      ),
    );
    setNotice(null);
  };

  /** Pending uploads plus existing files that must be copied into a renamed place folder. */
  const collectImageWrites = async (
    drafts: PlaceDraft[],
    places: CityPlace[],
  ): Promise<PendingPlaceImageWrite[]> => {
    const writes: PendingPlaceImageWrite[] = [];
    for (let index = 0; index < drafts.length; index += 1) {
      const draft = drafts[index]!;
      const place = places[index];
      if (!place) continue;
      for (const image of draft.images) {
        if (image.pending) {
          writes.push({ placeId: place.id, file: image.pending.file, blob: image.pending.blob });
        } else if (image.existing && draft.savedId && draft.savedId !== place.id) {
          const blob = await readPlaceImageBlob(
            platform.places,
            draft.savedId,
            image.existing.file,
          );
          if (!blob) throw new Error(`Could not read background image ${image.existing.file}.`);
          writes.push({ placeId: place.id, file: image.existing.file, blob });
        }
      }
    }
    return writes;
  };

  const selectPlace = (key: string) => {
    setSelectedKey(key);
    setNotice(null);
  };

  const removeEntry = (key: string, message?: string) => {
    const list = entriesRef.current;
    const index = list.findIndex((entry) => entry.key === key);
    if (index < 0 || list.length <= 1) return;
    const target = list[index];
    if (target) revokeEntryImages(target);
    const neighbor = list[index + 1] ?? list[index - 1] ?? null;
    setEntries(list.filter((entry) => entry.key !== key));
    setSelectedKey((previous) => (previous === key ? (neighbor?.key ?? null) : previous));
    setNotice({
      kind: 'ok',
      text:
        message ??
        `Removed “${target?.name.trim() || 'Untitled place'}” from the draft — Save all to apply.`,
    });
  };

  const requestRemoveSelected = () => {
    if (!selected || entries.length <= 1 || selected.savedId === null) return;
    setDialog({ type: 'remove', key: selected.key });
  };

  const discardSelectedPlace = () => {
    if (!selected || selected.savedId !== null || saving) return;
    removeEntry(selected.key, 'Draft discarded.');
  };

  const revertSelectedPlace = () => {
    if (!city || !selected || selected.savedId === null || saving) return;
    const saved = city.places.find((place) => place.id === selected.savedId);
    if (!saved) return;
    revokeEntryImages(selected);
    const restored = { ...placeToDraft(saved), key: selected.key };
    setEntries((previous) =>
      previous.map((entry) => (entry.key === selected.key ? restored : entry)),
    );
    setNotice({ kind: 'ok', text: `Reverted changes to “${saved.name}”.` });
  };

  const duplicateSelected = async () => {
    if (!selected || saving || duplicating) return;
    setDuplicating(true);
    try {
      const source = selected;
      const key = nextNewKey();
      const trimmed = source.name.trim();
      let name = trimmed;
      if (trimmed) {
        const suffix = ' (copy)';
        name =
          trimmed.length + suffix.length <= PLACE_LIMITS.name
            ? `${trimmed}${suffix}`
            : `${trimmed.slice(0, PLACE_LIMITS.name - suffix.length).trimEnd()}${suffix}`;
      }
      const images: PlaceImageDraft[] = [];
      for (const image of source.images) {
        if (image.pending) {
          const pending = createPendingPlaceImage(
            { name: image.pending.name, type: image.pending.mime, blob: image.pending.blob },
            image.time,
          );
          images.push(toPendingDraft(image.time, pending));
        } else if (image.existing && source.savedId) {
          const blob = await readPlaceImageBlob(
            platform.places,
            source.savedId,
            image.existing.file,
          );
          if (!blob) continue;
          const pending = createPendingPlaceImage(
            { name: image.existing.name || image.existing.file, type: image.existing.mime, blob },
            image.time,
          );
          images.push(toPendingDraft(image.time, pending));
        }
      }
      const copy: PlaceDraft = {
        key,
        id: null,
        savedId: null,
        name,
        backdrop: source.backdrop,
        icon: source.icon,
        color: source.color,
        summary: source.summary,
        description: source.description,
        images,
        minorCharacters: (source.minorCharacters ?? []).map((minor) => ({ ...minor })),
        order: null,
      };
      setEntries((previous) => [...previous, copy]);
      setSelectedKey(key);
      setNotice(null);
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not duplicate the place: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setDuplicating(false);
    }
  };

  /** Build the draft list containing the saved library plus only this place's change. */
  const draftsForSingleSave = (base: CityRecord, draft: PlaceDraft): PlaceDraft[] => {
    const baseDrafts = draftsFromCity(base);
    if (draft.savedId === null) return [...baseDrafts, draft];
    return baseDrafts.map((item) => (item.savedId === draft.savedId ? draft : item));
  };

  /** Validate just the selected place (plus name/id conflicts against every other place). */
  const errorsForSingleSave = (draft: PlaceDraft): PlaceErrors => {
    let base: PlaceErrors = { ...(errors.places[draft.key] ?? {}) };
    if (!base.name && duplicateNameConflict(draft, entriesRef.current)) {
      base = { ...base, name: 'Another place already uses this name.' };
    }
    if (!base.id && duplicateIdConflict(draft, entriesRef.current)) {
      base = { ...base, id: 'This place id is already used by another place.' };
    }
    return base;
  };

  const saveSelectedPlace = async () => {
    if (!city || !selected || busy) return;
    const draft = selected;
    const draftKey = draft.key;
    const isNew = draft.savedId === null;
    const placeErrors = errorsForSingleSave(draft);
    if (hasPlaceErrors(placeErrors)) {
      setShowErrors(true);
      setNotice({ kind: 'error', text: 'Fix the highlighted fields before saving.' });
      return;
    }

    setSavingTarget('place');
    try {
      const drafts = draftsForSingleSave(city, draft);
      const record = buildCityRecord(city, drafts, Date.now());
      const writes = await collectImageWrites(drafts, record.places);
      const savedRecord = await storeSave(record, writes);
      const savedPlace =
        savedRecord.places[drafts.findIndex((item) => item.key === draftKey)] ??
        savedRecord.places.find((place) => place.id === (draft.id ?? '').trim()) ??
        (isNew ? savedRecord.places[savedRecord.places.length - 1] : undefined);
      if (!savedPlace) throw new Error('The saved place could not be found.');
      revokeEntryImages(draft);
      const savedDraft = placeToDraft(savedPlace);
      setCity(savedRecord);
      setEntries((previous) =>
        previous.map((entry) => (entry.key === draftKey ? savedDraft : entry)),
      );
      setSelectedKey(savedDraft.key);
      setShowErrors(false);
      setNotice({
        kind: 'ok',
        text: `Saved “${savedPlace.name}” to the city library.`,
      });
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not save the place: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setSavingTarget(null);
    }
  };

  const saveAll = async () => {
    if (!city || busy) return;
    const drafts = entriesRef.current;
    const result = validatePlaces(drafts);
    const setupResult = validateCitySetup(setupDraft);
    const setupInvalid = hasCitySetupErrors(setupResult);
    if (setupInvalid || hasCityErrors(result)) {
      setShowErrors(true);
      if (setupInvalid) setCityOpen(true);
      const firstInvalid = drafts.find((entry) => hasPlaceErrors(result.places[entry.key] ?? {}));
      if (firstInvalid) setSelectedKey(firstInvalid.key);
      setNotice({
        kind: 'error',
        text: result.library ?? 'Fix the highlighted fields before saving.',
      });
      return;
    }

    setSavingTarget('all');
    const previousKey = selectedKeyRef.current;
    try {
      const record = buildCityRecord(city, drafts, Date.now(), setupDraft);
      const writes = await collectImageWrites(drafts, record.places);
      const savedRecord = await storeSave(record, writes);
      revokeDraftImages(drafts);
      const savedDrafts = draftsFromCity(savedRecord);
      const index = drafts.findIndex((entry) => entry.key === previousKey);
      const nextSelected = index >= 0 ? savedDrafts[index] : undefined;
      setCity(savedRecord);
      setSetupDraft(cloneCitySetup(citySetupOf(savedRecord)));
      setEntries(savedDrafts);
      setSelectedKey(nextSelected?.key ?? savedDrafts[0]?.key ?? null);
      setShowErrors(false);
      setNotice({
        kind: 'ok',
        text: `Saved ${savedRecord.places.length} place${savedRecord.places.length === 1 ? '' : 's'} to the city library.`,
      });
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not save the city: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setSavingTarget(null);
    }
  };

  const revertAll = () => {
    if (!city || busy) return;
    revokeDraftImages(entriesRef.current);
    const drafts = draftsFromCity(city);
    setSetupDraft(cloneCitySetup(citySetupOf(city)));
    setEntries(drafts);
    setSelectedKey((previous) =>
      previous && drafts.some((draft) => draft.key === previous)
        ? previous
        : (drafts[0]?.key ?? null),
    );
    setShowErrors(false);
    setNotice({ kind: 'ok', text: 'Reverted to the saved city.' });
  };

  const handleImportArchive = async () => {
    if (busy) return;
    let pickedFiles: Awaited<ReturnType<typeof platform.files.pickFiles>> = [];
    try {
      pickedFiles = await platform.files.pickFiles({
        description: 'Place .zip archives',
        extensions: ['zip'],
        mimeTypes: [PLACE_ARCHIVE_MIME],
      });
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not open the archive picker: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
      return;
    }
    if (pickedFiles.length === 0) return;

    const baseCity = cityRef.current;
    if (!baseCity) return;
    setArchiving(true);
    try {
      const takenIds = new Set<string>(baseCity.places.map((place) => place.id));
      for (const entry of entriesRef.current) {
        if (entry.id?.trim()) takenIds.add(entry.id.trim());
        if (entry.savedId) takenIds.add(entry.savedId);
        takenIds.add(entry.key);
      }
      for (const id of await platform.places.listIds()) takenIds.add(id);
      const orders = baseCity.places
        .map((place) => place.order)
        .filter((order): order is number => typeof order === 'number' && Number.isFinite(order));
      let nextOrder = Math.max(
        baseCity.places.length,
        orders.length > 0 ? Math.max(...orders) + 1 : 0,
      );

      const importedPlaces: CityPlace[] = [];
      const failures: string[] = [];
      let skippedTotal = 0;
      for (const picked of pickedFiles) {
        try {
          const result = await importPlacesFromArchive(platform.places, picked.bytes, {
            takenIds,
            cityName: baseCity.cityName,
            startOrder: nextOrder,
          });
          for (const place of result.places) {
            takenIds.add(place.id);
            importedPlaces.push(place);
          }
          nextOrder += result.places.length;
          skippedTotal += result.skipped;
        } catch (caught) {
          failures.push(
            `Could not import ${picked.name}: ${caught instanceof Error ? caught.message : String(caught)}`,
          );
        }
      }

      if (importedPlaces.length > 0) {
        const mergedCity: CityRecord = {
          ...baseCity,
          places: [...baseCity.places, ...importedPlaces],
          updatedAt: Date.now(),
        };
        const savedRecord = await storeSave(mergedCity);
        const importedDrafts = savedRecord.places
          .slice(baseCity.places.length)
          .map((place) => ({ ...placeToDraft(place), key: nextNewKey() }));
        setCity(savedRecord);
        setEntries((previous) => [...previous, ...importedDrafts]);
        if (importedDrafts[0]) setSelectedKey(importedDrafts[0].key);
        setShowErrors(false);
      }

      const count = importedPlaces.length;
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
          text: `Imported ${count} place${count === 1 ? '' : 's'} from ${fromText}${skippedText}.`,
        });
      } else {
        const summary =
          count > 0 && successCount > 0
            ? `Imported ${count} place${count === 1 ? '' : 's'} from ${successCount} of ${pickedFiles.length} archives${skippedText}. `
            : '';
        setNotice({ kind: 'error', text: `${summary}${failures.join(' ')}` });
      }
    } catch (caught) {
      const label = pickedFiles.length === 1 ? pickedFiles[0]!.name : 'the selected archives';
      setNotice({
        kind: 'error',
        text: `Could not import ${label}: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setArchiving(false);
    }
  };

  const exportSelectedArchive = async () => {
    if (busy) return;
    const entry = entriesRef.current.find((item) => item.key === selectedKeyRef.current);
    if (!entry?.savedId) return;
    const savedId = entry.savedId;
    const savedPlace = cityRef.current?.places.find((place) => place.id === savedId);
    setArchiving(true);
    try {
      const bytes = await exportPlacesToZip(
        platform.places,
        [savedId],
        savedPlace ? [savedPlace] : [],
      );
      const fileName = `${savedId}.zip`;
      platform.files.saveFile(fileName, placeArchiveBlob(bytes), PLACE_ARCHIVE_MIME);
      setNotice({
        kind: 'ok',
        text: `Exported ${entry.name.trim() || 'Untitled place'} to ${fileName}.`,
      });
    } catch (caught) {
      setNotice({
        kind: 'error',
        text: `Could not export the place: ${caught instanceof Error ? caught.message : String(caught)}`,
      });
    } finally {
      setArchiving(false);
    }
  };

  const cancelJob = (id: string) => {
    jobCancels.current.get(id)?.();
  };

  const startJob = (
    label: string,
    run: (
      connection: NonNullable<ReturnType<typeof activeConnection>>,
      settings: ReturnType<typeof useSettings.getState>['settings'],
      signal: AbortSignal,
    ) => Promise<void>,
  ) => {
    const settings = useSettings.getState().settings;
    const connection = activeConnection(settings);
    if (!connection || !isConnectionConfigured(connection)) {
      setAddDialogOpen(false);
      setNotice({
        kind: 'error',
        text: 'No story engine is connected. Connect a provider in Settings, then try again.',
        action: { label: 'Open Settings', run: () => useUI.getState().openSettings() },
      });
      return;
    }
    jobCounter.current += 1;
    const id = `job_${jobCounter.current}`;
    const controller = new AbortController();
    jobControllers.current.set(id, controller);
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
    setJobs((previous) => [...previous, { id, label }]);
    setAddDialogOpen(false);
    setNotice(null);
    void (async () => {
      try {
        await run(connection, settings, controller.signal);
      } catch (caught) {
        if (controller.signal.aborted) return;
        setNotice({ kind: 'error', text: requestErrorMessage(caught, 'The request failed.') });
      } finally {
        jobControllers.current.delete(id);
        jobCancels.current.delete(id);
        setJobs((previous) => previous.filter((job) => job.id !== id));
      }
    })();
  };

  /** Generate a new place draft from a prompt with the model in the background. */
  const handleGeneratePlace = (description: string) => {
    startJob('Generating a place from your prompt…', async (connection, settings, signal) => {
      const existingNames = entriesRef.current
        .map((entry) => entry.name.trim())
        .filter((name) => name.length > 0);
      const messages: ChatMessage[] = [
        { role: 'system', content: placeGenerationSystemPrompt() },
        { role: 'user', content: placeGenerationUserMessage(description, existingNames) },
      ];
      const generated = await requestPlace(connection, settings, messages, signal);
      if (signal.aborted) return;
      const key = nextNewKey();
      const draft: PlaceDraft = { ...createPlaceDraft(key), ...generated };
      setEntries((previous) => [...previous, draft]);
      setNotice({
        kind: 'ok',
        text: `Generated “${draft.name}” from your prompt — review the draft and Save place.`,
        action: { label: 'Review', run: () => setSelectedKey(key) },
      });
    });
  };

  const confirmDialog = () => {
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
    removeEntry(key);
  };

  const goBack = () => {
    if (dirty || jobs.length > 0) setDialog({ type: 'leave' });
    else setScreen('mainMenu');
  };

  const removeTarget =
    dialog?.type === 'remove' ? (entries.find((entry) => entry.key === dialog.key) ?? null) : null;
  const selectedAccent = selected ? (normalizeHex(selected.color) ?? undefined) : undefined;

  return (
    <main
      className={styles.screen}
      aria-label="City & Places"
      style={selectedAccent ? ({ '--place-accent': selectedAccent } as CSSProperties) : undefined}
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
          <div className={styles.atlasEmblem}>
            <span className={styles.emblemCode} aria-hidden="true">
              ATLAS // {String(entries.length).padStart(2, '0')}
            </span>
            <div className={styles.emblemWing}>
              <h1 className={styles.pageTitle}>City &amp; Places</h1>
            </div>
          </div>
          {dirty && (
            <span className={styles.dirtyPulse} aria-hidden="true">
              <span className={styles.dirtyPip} />
              <span>UNSAVED</span>
            </span>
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
          <button
            type="button"
            className={styles.btnOutline}
            onClick={openAddDialog}
            disabled={saving || !city}
          >
            <span className={styles.unskew}>+ Add place</span>
          </button>
          <button
            type="button"
            className={styles.btnGhost}
            onClick={revertAll}
            disabled={!dirty || saving || !city}
          >
            <span className={styles.unskew}>Revert all</span>
          </button>
          <button
            type="button"
            className={styles.btnPrimary}
            onClick={() => void saveAll()}
            disabled={!dirty || saving || !city}
          >
            <span className={styles.unskew}>{savingTarget === 'all' ? 'Saving…' : 'Save all'}</span>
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

      {jobs.length > 0 && (
        <div className={styles.jobs} role="status" aria-live="polite" aria-label="Background work">
          {jobs.map((job) => (
            <div key={job.id} className={styles.job}>
              <span className={styles.jobSpinner} aria-hidden="true" />
              <span className={styles.jobLabel}>{job.label}</span>
              <button type="button" className={styles.jobCancel} onClick={() => cancelJob(job.id)}>
                Cancel
              </button>
            </div>
          ))}
        </div>
      )}

      {!city ? (
        <div className={styles.loading} role="status">
          <span className={styles.loadingSpinner} aria-hidden="true" />
          <p className={styles.loadingText}>Loading the city…</p>
        </div>
      ) : (
        <>
          <div className={styles.cityBandWrap}>
            <section className={styles.cityBand} aria-label="Default setup">
              <div className={styles.cityBandHead}>
                <div className={styles.cityTitleGroup}>
                  <span className={styles.cityIcon} aria-hidden="true">
                    <IconPin size={15} />
                  </span>
                  <h2 className={styles.cityName}>Default Setup</h2>
                  {setupDraft.cityName.trim() && (
                    <span className={styles.cityNameBadge} aria-hidden="true">
                      <span>{setupDraft.cityName.trim()}</span>
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className={styles.cityToggle}
                  aria-haspopup="dialog"
                  aria-expanded={cityOpen}
                  aria-controls="city-default-details-modal"
                  onClick={() => setCityOpen(true)}
                >
                  <span className={styles.unskew}>Edit details</span>
                </button>
              </div>
            </section>
          </div>

          <div className={styles.stageViewport}>
            <section className={styles.editorPane} aria-label="Place editor">
              {selected ? (
                <PlaceEditor
                  entry={selected}
                  errors={selectedErrors}
                  showErrors={showErrors}
                  dirty={selectedDirty}
                  canRemove={entries.length > 1}
                  saving={saving}
                  savingPlace={savingTarget === 'place'}
                  duplicating={duplicating}
                  exporting={archiving}
                  onChange={(patch) => updatePlace(selected.key, patch)}
                  onAddImage={(time, file) => addPlaceImage(selected.key, time, file)}
                  onRemoveImage={(imageKey) => removePlaceImage(selected.key, imageKey)}
                  onSave={() => void saveSelectedPlace()}
                  onDuplicate={() => void duplicateSelected()}
                  onExport={() => void exportSelectedArchive()}
                  onRevert={revertSelectedPlace}
                  onDiscard={discardSelectedPlace}
                  onRemove={requestRemoveSelected}
                />
              ) : (
                <div className={styles.placeholder}>
                  <div className={styles.placeholderWatermark} aria-hidden="true">
                    00 // ATLAS
                  </div>
                  <p className={styles.placeholderTitle}>No places yet</p>
                  <p className={styles.placeholderText}>
                    Add a place to the city library. The apartment is defined per run in the New
                    Game wizard and never appears here.
                  </p>
                </div>
              )}
            </section>

            <aside className={styles.placesDock} aria-label="Place library">
              <div className={styles.placesRailHead}>
                <span className={styles.listKicker} aria-hidden="true">
                  ATLAS
                </span>
                <span className={styles.listTitle}>Places</span>
                <span className={styles.listCount}>{String(entries.length).padStart(2, '0')}</span>
              </div>
              {entries.length === 0 ? (
                <p className={styles.listEmpty}>No places yet.</p>
              ) : (
                <div className={styles.placesTrack} role="listbox" aria-label="Places">
                  {entries.map((entry, index) => {
                    const active = selected?.key === entry.key;
                    const placeErrors = errors.places[entry.key] ?? {};
                    const hasError =
                      showErrors &&
                      (hasPlaceErrors(placeErrors) ||
                        duplicateNameConflict(entry, entries) ||
                        duplicateIdConflict(entry, entries));
                    const saved = entry.savedId ? savedById.get(entry.savedId) : undefined;
                    const unsaved =
                      entry.savedId === null
                        ? 'New'
                        : isDraftPlaceUnsaved(saved, entry)
                          ? 'Unsaved'
                          : null;
                    const hint = entry.summary.trim() || 'No summary yet';
                    const iconColor = normalizeHex(entry.color) ?? '#38bdf8';
                    return (
                      <button
                        key={entry.key}
                        type="button"
                        role="option"
                        aria-selected={active}
                        className={`${styles.placeCard} ${active ? styles.placeCardActive : ''}`}
                        style={{ '--place-accent': iconColor } as CSSProperties}
                        onClick={() => selectPlace(entry.key)}
                      >
                        <span className={styles.placeCardInner}>
                          <span
                            className={styles.placeIcon}
                            data-icon={entry.icon}
                            style={{
                              color: iconColor,
                              borderColor: withAlpha(iconColor, 0.5),
                              background: withAlpha(iconColor, 0.16),
                            }}
                            aria-hidden="true"
                          >
                            <PlaceIcon icon={entry.icon} size={17} />
                          </span>
                          <span className={styles.itemText}>
                            <span className={styles.placeTopLine}>
                              <span className={styles.itemIndex} aria-hidden="true">
                                {String(index + 1).padStart(2, '0')}
                              </span>
                              <span className={styles.itemName}>
                                {entry.name.trim() || 'Untitled place'}
                              </span>
                            </span>
                            <span className={styles.itemSub} title={hint}>
                              {hint}
                            </span>
                          </span>
                          {hasError && (
                            <span className={styles.errorDot} role="img" aria-label="Has errors" />
                          )}
                          {unsaved && (
                            <span className={styles.itemFlag}>
                              <span>{unsaved}</span>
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
        </>
      )}

      {addDialogOpen && (
        <AddPlaceDialog
          onClose={() => setAddDialogOpen(false)}
          onBlank={handleAddBlankPlace}
          onGenerate={handleGeneratePlace}
          onImport={() => {
            setAddDialogOpen(false);
            void handleImportArchive();
          }}
        />
      )}

      {cityOpen && (
        <Modal
          labelledBy="city-default-details-title"
          wide
          onClose={() => setCityOpen(false)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="city-default-details-title" className={styles.dialogTitle}>
                Default Setup
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button
                type="button"
                className={styles.btnPrimary}
                onClick={() => setCityOpen(false)}
              >
                <span className={styles.unskew}>Done</span>
              </button>
            </div>
          }
        >
          <div id="city-default-details-modal" className={styles.cityModalBody}>
            <div className={styles.cityField}>
              <label htmlFor="city-name" className={styles.cityLabel}>
                City name
              </label>
              <input
                id="city-name"
                className={`${styles.input} ${setupError('cityName') ? styles.invalid : ''}`}
                type="text"
                value={setupDraft.cityName}
                maxLength={CITY_LIMITS.cityName}
                autoComplete="off"
                spellCheck={false}
                aria-invalid={setupError('cityName') ? true : undefined}
                aria-describedby={setupError('cityName') ? 'city-name-error' : undefined}
                onChange={(event) => updateSetup({ cityName: event.target.value })}
              />
              {setupError('cityName') && (
                <p id="city-name-error" className={styles.fieldError} role="alert">
                  {setupError('cityName')}
                </p>
              )}
            </div>
            <div className={styles.cityModalGrid}>
              <div className={styles.cityField}>
                <label htmlFor="city-premise" className={styles.cityLabel}>
                  City Premise
                </label>
                <textarea
                  id="city-premise"
                  className={`${styles.textarea} ${styles.cityTextarea} ${setupError('premise') ? styles.invalid : ''}`}
                  value={setupDraft.premise}
                  maxLength={CITY_LIMITS.premise}
                  rows={5}
                  spellCheck={false}
                  aria-invalid={setupError('premise') ? true : undefined}
                  aria-describedby={setupError('premise') ? 'city-premise-error' : undefined}
                  onChange={(event) => updateSetup({ premise: event.target.value })}
                />
                {setupError('premise') && (
                  <p id="city-premise-error" className={styles.fieldError} role="alert">
                    {setupError('premise')}
                  </p>
                )}
              </div>
              <div className={styles.cityField}>
                <label htmlFor="city-style-guide" className={styles.cityLabel}>
                  Style guide
                </label>
                <textarea
                  id="city-style-guide"
                  className={`${styles.textarea} ${styles.cityTextarea} ${setupError('styleGuide') ? styles.invalid : ''}`}
                  value={setupDraft.styleGuide}
                  maxLength={CITY_LIMITS.styleGuide}
                  rows={5}
                  spellCheck={false}
                  aria-invalid={setupError('styleGuide') ? true : undefined}
                  aria-describedby={
                    setupError('styleGuide') ? 'city-style-guide-error' : undefined
                  }
                  onChange={(event) => updateSetup({ styleGuide: event.target.value })}
                />
                {setupError('styleGuide') && (
                  <p id="city-style-guide-error" className={styles.fieldError} role="alert">
                    {setupError('styleGuide')}
                  </p>
                )}
              </div>
              <div className={styles.cityField}>
                <label htmlFor="city-opening" className={styles.cityLabel}>
                  Opening narration prompt
                </label>
                <textarea
                  id="city-opening"
                  className={`${styles.textarea} ${styles.cityTextarea} ${setupError('openingInstructions') ? styles.invalid : ''}`}
                  value={setupDraft.openingInstructions}
                  maxLength={CITY_LIMITS.openingInstructions}
                  rows={5}
                  spellCheck={false}
                  aria-invalid={setupError('openingInstructions') ? true : undefined}
                  aria-describedby={
                    setupError('openingInstructions') ? 'city-opening-error' : undefined
                  }
                  onChange={(event) => updateSetup({ openingInstructions: event.target.value })}
                />
                {setupError('openingInstructions') && (
                  <p id="city-opening-error" className={styles.fieldError} role="alert">
                    {setupError('openingInstructions')}
                  </p>
                )}
              </div>
            </div>
            <div className={styles.cityModalSection}>
              <h3 className={styles.cityLabel}>Season summaries</h3>
              <div className={styles.cityModalSeasons}>
                {SEASON_IDS.map((season) => {
                  const id = `city-season-${season}`;
                  return (
                    <div key={season} className={styles.cityField}>
                      <label htmlFor={id} className={styles.cityLabel}>
                        {SEASON_LABELS[season]}
                      </label>
                      <textarea
                        id={id}
                        className={`${styles.textarea} ${styles.cityTextarea}`}
                        value={setupDraft.seasonNotes?.[season] ?? ''}
                        maxLength={SEASON_NOTE_MAX}
                        rows={3}
                        spellCheck={false}
                        placeholder={`Optional atmosphere, weather, and rhythms for ${SEASON_LABELS[season].toLowerCase()}.`}
                        onChange={(event) =>
                          updateSetup({
                            seasonNotes: {
                              ...(setupDraft.seasonNotes ?? {}),
                              [season]: event.target.value,
                            },
                          })
                        }
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {dialog?.type === 'remove' && removeTarget && (
        <Modal
          labelledBy="city-dialog-title"
          onClose={() => setDialog(null)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="city-dialog-title" className={styles.dialogTitle}>
                Remove place?
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={() => setDialog(null)}>
                <span className={styles.unskew}>Cancel</span>
              </button>
              <button type="button" className={styles.btnDangerSolid} onClick={confirmDialog}>
                <span className={styles.unskew}>Remove place</span>
              </button>
            </div>
          }
        >
          <p className={styles.dialogText}>
            Remove <strong>{removeTarget.name.trim() || 'Untitled place'}</strong> from the city
            library? It is removed from the draft now and from the saved library when you click{' '}
            <strong>Save all</strong>.
          </p>
        </Modal>
      )}

      {dialog?.type === 'leave' && (
        <Modal
          labelledBy="city-dialog-title"
          onClose={() => setDialog(null)}
          header={
            <div className={styles.dialogHeader}>
              <h2 id="city-dialog-title" className={styles.dialogTitle}>
                {dirty ? 'Leave with unsaved changes?' : 'Leave while a request is running?'}
              </h2>
            </div>
          }
          footer={
            <div className={styles.dialogFooter}>
              <button type="button" className={styles.btnGhost} onClick={() => setDialog(null)}>
                <span className={styles.unskew}>Stay</span>
              </button>
              <button type="button" className={styles.btnDangerSolid} onClick={confirmDialog}>
                <span className={styles.unskew}>
                  {dirty ? 'Discard & leave' : 'Cancel request & leave'}
                </span>
              </button>
            </div>
          }
        >
          <p className={styles.dialogText}>
            {dirty &&
              'Your changes to the city’s default setup and places will be discarded if you go back to the Main Menu now.'}
            {dirty && jobs.length > 0 && ' '}
            {jobs.length > 0 &&
              (jobs.length === 1
                ? 'A background request is still running and will be cancelled if you leave.'
                : `${jobs.length} background requests are still running and will be cancelled if you leave.`)}
          </p>
        </Modal>
      )}
    </main>
  );
}
