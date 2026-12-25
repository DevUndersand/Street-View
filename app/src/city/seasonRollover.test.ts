import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDefaultCity } from '@/city/city';
import { platform } from '@/platform';
import { buildGameSave } from '@/repositories/saveRepo';
import { normalizeSettings } from '@/schemas';
import type { EngineConnection } from '@/engine/connections';
import { buildNewGameSnapshot, createSetupDraft } from '@/wizard/setup';
import {
  applySeasonRollover,
  buildSeasonSummary,
  needsSeasonRollover,
  normalizeSeasonSummaries,
  runSeasonRolloverIfNeeded,
} from './seasonRollover';

const CONNECTION: EngineConnection = {
  id: 'test',
  name: 'Test provider',
  baseUrl: 'https://api.test/v1',
  model: 'test-model',
  apiKey: 'sk-test',
  updatedAt: 1,
};

function makeSave(startDate: string, generatedThrough?: string, day = 1) {
  const city = createDefaultCity(1);
  const draft = createSetupDraft(
    city,
    ['maya_chen'],
    1,
    {},
    {
      placeIds: city.places.map((place) => place.id),
      characterIds: ['maya_chen'],
    },
  );
  const snapshot = buildNewGameSnapshot(
    {
      ...draft,
      startDate,
      importantDatesGeneratedThrough: generatedThrough,
    },
    city,
    1,
  );
  const save = buildGameSave(snapshot, { id: 'save_rollover', now: 1 });
  return { ...save, clock: { day, slot: 'morning' as const } };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('seasonRollover', () => {
  it('returns null when importantDatesGeneratedThrough is missing or still covers the current date', () => {
    expect(needsSeasonRollover(makeSave('2026-03-01'))).toBeNull();
    expect(needsSeasonRollover(makeSave('2026-03-01', '2026-05-31', 92))).toBeNull();
  });

  it('detects when the run date crosses past importantDatesGeneratedThrough and plans the new season', () => {
    // 2026-03-01 + 92 days (day 93) = 2026-06-01 (start of summer)
    const save = makeSave('2026-03-01', '2026-05-31', 93);
    const plan = needsSeasonRollover(save);
    expect(plan).not.toBeNull();
    expect(plan!.previousSeason).toBe('spring');
    expect(plan!.previousYear).toBe(2026);
    expect(plan!.window.season).toBe('summer');
    expect(plan!.window.startDate).toBe('2026-06-01');
    expect(plan!.window.endDate).toBe('2026-08-31');
    expect(plan!.assignedSlots.length).toBeGreaterThan(0);
  });

  it('builds a deterministic season summary and applies rollover immutably without duplicates', () => {
    const save = {
      ...makeSave('2026-03-01', '2026-05-31', 93),
      storyFacts: ['Found the hidden river path.'],
    };
    const plan = needsSeasonRollover(save)!;
    const summary = buildSeasonSummary(save, 'spring', 2026, 'St. Clair Falls');
    expect(summary.summary).toContain('Spring 2026');
    expect(summary.summary).toContain('Found the hidden river path.');

    const event = {
      id: 'evt_summer_jam',
      kind: 'local_event' as const,
      scale: 'medium' as const,
      title: 'Falls Patio Jam',
      detail: 'Live acoustic sets by the water.',
      month: 6,
      day: 6,
      year: 2026,
    };
    const rolled = applySeasonRollover(save, plan, [event], summary);
    expect(rolled.snapshot.city.importantDatesGeneratedThrough).toBe('2026-08-31');
    expect(rolled.seasonSummaries).toEqual([summary]);
    expect(rolled.snapshot.city.importantDates?.some((d) => d.id === 'evt_summer_jam')).toBe(true);
    expect(needsSeasonRollover(rolled)).toBeNull();

    // Re-applying same summary/event does not duplicate.
    const twice = applySeasonRollover(rolled, plan, [event], summary);
    expect(twice.seasonSummaries).toHaveLength(1);
    expect(
      twice.snapshot.city.importantDates?.filter((d) => d.id === 'evt_summer_jam'),
    ).toHaveLength(1);
  });

  it('normalizes persisted season summaries safely', () => {
    expect(
      normalizeSeasonSummaries([
        { season: 'spring', year: 2026, summary: '  Good season.  ' },
        { season: 'spring', year: 2026, summary: 'Duplicate' },
        { season: 'invalid', year: 2026, summary: 'Nope' },
        { season: 'summer', year: 2026, summary: '   ' },
      ]),
    ).toEqual([{ season: 'spring', year: 2026, summary: 'Good season.' }]);
  });

  it('advances the season window safely even if the LLM request fails', async () => {
    const save = makeSave('2026-03-01', '2026-05-31', 93);
    vi.spyOn(platform.http, 'request').mockRejectedValue(new Error('offline'));

    const rolled = await runSeasonRolloverIfNeeded({
      save,
      connection: CONNECTION,
      settings: normalizeSettings({}),
      signal: new AbortController().signal,
    });
    expect(rolled.snapshot.city.importantDatesGeneratedThrough).toBe('2026-08-31');
    expect(rolled.seasonSummaries).toHaveLength(1);
  });
});
