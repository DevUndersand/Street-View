import { platform } from '@/platform';

export const LAYOUT_KEY = 'lantern.layout.v1';

/** Clear the saved floating-window layout (positions, sizes, collapsed state). */
export function resetWindowLayout(): void {
  platform.prefs.removeItem(LAYOUT_KEY);
}
