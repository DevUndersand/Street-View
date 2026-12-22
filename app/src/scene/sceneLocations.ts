/**
 * Shared scene-location helpers: convert run places into scene location
 * contexts, build the filtered Known Locations list for prompts, and render
 * the Known Locations Markdown section.
 */
import { resolveCityTag } from '@/city/cityTag';
import type { GameSave } from '@/repositories/saveRepo';
import type { SnapshotPlace } from '@/wizard/setup';
import type { SceneStartLocationContext } from './startScene';

function cityText(value: string, cityName: string): string {
  return resolveCityTag(value.trim(), cityName);
}

export function buildLocationContextFromPlace(
  place: SnapshotPlace,
  cityName: string,
): SceneStartLocationContext {
  return {
    id: `place:${place.id}`,
    name: cityText(place.name.trim() || place.id, cityName),
    backdrop: place.backdrop,
    icon: place.icon,
    color: place.color,
    summary: cityText(place.summary, cityName),
    description: cityText(place.description, cityName),
    minorCharacters: (place.minorCharacters ?? []).map((minor) => ({
      id: minor.id,
      name: cityText(minor.name, cityName),
      summary: cityText(minor.summary, cityName),
    })),
    home: place.home === true,
    minor: false,
  };
}

/**
 * Known Locations for scene prompts: public places + discovered places +
 * protagonist home + present-cast homes; excludes undiscovered absent-cast
 * homes.
 */
export function buildSceneKnownLocations(
  save: GameSave,
  presentCastRawIds: readonly string[],
): SceneStartLocationContext[] {
  const snapshot = save.snapshot;
  const cityName = snapshot.city.cityName;
  const presentHomes = new Set<string>();
  for (const rawId of presentCastRawIds) {
    const homeId = snapshot.cast[rawId]?.homeLocationId;
    if (homeId) presentHomes.add(homeId);
  }
  return snapshot.city.places
    .filter(
      (place) =>
        place.home === true ||
        presentHomes.has(place.id) ||
        place.discovered === true ||
        !place.id.startsWith('home_'),
    )
    .map((place) => buildLocationContextFromPlace(place, cityName));
}

export function sceneLocationContextById(
  locations: readonly SceneStartLocationContext[],
  id: string | null | undefined,
): SceneStartLocationContext | null {
  if (!id) return null;
  return locations.find((location) => location.id === id) ?? null;
}

export function buildKnownLocationsMarkup(
  locations: readonly SceneStartLocationContext[],
  cityName: string,
  options: { includeSummary?: boolean } = {},
): string {
  if (locations.length === 0) return '';
  const includeSummary = options.includeSummary ?? true;
  const lines = ['## Known Locations', ''];
  for (const location of locations) {
    const id = location.id ?? 'new';
    const name = cityText(location.name || id, cityName);
    const summary = includeSummary ? cityText(location.summary, cityName) : '';
    lines.push(
      `- **${name}** (id: ${id}${location.home ? ', current home' : ''})${
        summary ? ` — ${summary}` : ''
      }`,
    );
  }
  return lines.join('\n');
}
