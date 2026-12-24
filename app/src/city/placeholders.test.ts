import { describe, expect, it } from 'vitest';
import { BACKDROP_IDS } from './city';
import {
  characterPlaceholderImagePath,
  findCharacterPlaceholderPath,
  isCharacterPlaceholderPath,
  placeholderImagePath,
  placeholderTargetFromPath,
} from './placeholders';
import { TIME_OF_DAY_IDS } from './timeOfDay';

describe('placeholder backdrop paths', () => {
  it('names files <type>/<time>.<ext> with an extension from the upload', () => {
    expect(placeholderImagePath('cafe', 'morning', 'My Café Photo.JPG', 'image/jpeg')).toBe(
      'cafe/morning.jpg',
    );
    expect(placeholderImagePath('park', 'afternoon', 'park.png', 'image/png')).toBe(
      'park/afternoon.png',
    );
    expect(placeholderImagePath('bar', 'evening', 'evening.webp', 'image/webp')).toBe(
      'bar/evening.webp',
    );
    expect(placeholderImagePath('library', 'afternoon', 'no-mime', '')).toBe(
      'library/afternoon.png',
    );
    expect(placeholderImagePath('market', 'evening', 'photo.svg', 'image/svg+xml')).toBe(
      'market/evening.svg',
    );
  });

  it('maps every type/time path back and rejects unknown targets', () => {
    for (const type of BACKDROP_IDS) {
      for (const time of TIME_OF_DAY_IDS) {
        const path = placeholderImagePath(type, time, 'x.png', 'image/png');
        expect(placeholderTargetFromPath(path)).toEqual({ type, time });
      }
    }
    expect(placeholderTargetFromPath('CAFE/MORNING.JPG')).toEqual({
      type: 'cafe',
      time: 'morning',
    });
    expect(placeholderTargetFromPath('spaceship/morning.png')).toBeNull();
    expect(placeholderTargetFromPath('cafe/dawn.png')).toBeNull();
    expect(placeholderTargetFromPath('cafe.png')).toBeNull();
    expect(placeholderTargetFromPath('cafe/morning.png.png')).toBeNull();
    expect(placeholderTargetFromPath('cafe/morning/extra.png')).toBeNull();
    // The character slot lives in the same folder but is not a location backdrop.
    expect(placeholderTargetFromPath('character/image.png')).toBeNull();
  });

  it('names and finds the single character image placeholder', () => {
    expect(characterPlaceholderImagePath('Maya Sprite.JPG', 'image/jpeg')).toBe(
      'character/image.jpg',
    );
    expect(characterPlaceholderImagePath('sprite.webp', 'image/webp')).toBe('character/image.webp');
    expect(characterPlaceholderImagePath('no-mime', '')).toBe('character/image.png');
    expect(isCharacterPlaceholderPath('character/image.png')).toBe(true);
    expect(isCharacterPlaceholderPath('CHARACTER/IMAGE.SVG')).toBe(true);
    expect(isCharacterPlaceholderPath('character/other.png')).toBe(false);
    expect(isCharacterPlaceholderPath('character/image.txt')).toBe(false);
    expect(isCharacterPlaceholderPath('cafe/image.png')).toBe(false);
    expect(findCharacterPlaceholderPath(['cafe/morning.png', 'character/image.webp'])).toBe(
      'character/image.webp',
    );
    expect(findCharacterPlaceholderPath(['cafe/morning.png'])).toBeNull();
  });
});
