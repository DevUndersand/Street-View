/** Shared ids for the home hub's floating windows and phone apps. */
export type HubWindowId =
  'calendar' | 'inspector' | 'saves' | 'profile' | 'contacts' | 'locations' | 'messaging';

/** Every app icon on the phone home screen. */
export type PhoneAppId = HubWindowId | 'settings' | 'menu';

export interface HubWindowDef {
  title: string;
  /** Default floating window width in pixels. */
  width: number;
}

export const HUB_WINDOW_DEFS: Record<HubWindowId, HubWindowDef> = {
  calendar: { title: 'Calendar', width: 398 },
  inspector: { title: 'Inspector', width: 672 },
  saves: { title: 'Save / Load', width: 330 },
  profile: { title: 'Profile', width: 320 },
  contacts: { title: 'Contacts', width: 318 },
  locations: { title: 'Locations', width: 338 },
  messaging: { title: 'Messaging', width: 322 },
};

/** Stable render order for open floating windows. */
export const HUB_WINDOW_IDS: readonly HubWindowId[] = [
  'calendar',
  'inspector',
  'saves',
  'profile',
  'contacts',
  'locations',
  'messaging',
];
