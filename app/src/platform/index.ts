import type { PlatformAdapter } from './types';
import { createWebPlatform } from './web/createWebPlatform';

/**
 * The active platform adapter. The web adapter is the default.
 * A desktop shell (Electron/Tauri) will select a createDesktopPlatform() here later —
 * everything else in the app stays unchanged.
 */
export const platform: PlatformAdapter = createWebPlatform();

export * from './types';
