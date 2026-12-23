/**
 * UI theming engine (TDD §13 "UI theming & color profiles").
 *
 * Five color roles — Primary, Accent, Secondary, Action, Text — define a
 * profile. Every surface, line, glow and backdrop shade is derived
 * deterministically here and applied as CSS custom properties on :root.
 * Colors are a browser-level preference and never touch saves, timers or AI
 * calls.
 */

export interface UiColors {
  primary: string;
  accent: string;
  secondaryAccent: string;
  actionAccent: string;
  text: string;
}

export interface UiProfile {
  id: string;
  name: string;
  colors: UiColors;
  builtIn?: boolean;
  updatedAt: number;
}

export interface UiSettings {
  schemaVersion: 1;
  activeProfileId: string;
  profiles: UiProfile[];
  /** When true, the active location's accent replaces the profile's Accent role in the UI. */
  useLocationAccent: boolean;
  /** When true, draw a debug border around the scene character stage. */
  showSceneStageBorder: boolean;
}

export const BUILT_IN_PROFILE_ID = 'kinetic';
export const MIN_CONTRAST_RATIO = 4.5;
export const MIN_ACCENT_CONTRAST_RATIO = 3.0;

export function isLightPrimary(primaryHex: string): boolean {
  return relativeLuminance(primaryHex) > 0.35;
}

/** Fallback Secondary accent when migrating legacy 3-color profiles. */
export function defaultSecondaryAccent(primaryHex: string): string {
  return isLightPrimary(primaryHex) ? '#be185d' : '#f43f5e';
}

/** Fallback Action accent when migrating legacy 3-color profiles. */
export function defaultActionAccent(primaryHex: string): string {
  return isLightPrimary(primaryHex) ? '#15803d' : '#a3e635';
}

export const KINETIC_COLORS: UiColors = Object.freeze({
  primary: '#081024',
  accent: '#38bdf8',
  secondaryAccent: '#f43f5e',
  actionAccent: '#a3e635',
  text: '#f3f7ff',
});

export const KINETIC_PROFILE: UiProfile = Object.freeze({
  id: 'kinetic',
  name: 'Kinetic',
  colors: KINETIC_COLORS,
  builtIn: true,
  updatedAt: 0,
});

export const LANTERN_COLORS: UiColors = Object.freeze({
  primary: '#0b1014',
  accent: '#e0a066',
  secondaryAccent: '#d97762',
  actionAccent: '#8fe0b4',
  text: '#f1e9dd',
});

export const LANTERN_PROFILE: UiProfile = Object.freeze({
  id: 'lantern',
  name: 'Lantern',
  colors: LANTERN_COLORS,
  builtIn: true,
  updatedAt: 0,
});

export const DAYLIGHT_PROFILE: UiProfile = Object.freeze({
  id: 'daylight',
  name: 'Daylight',
  colors: Object.freeze({
    primary: '#f4efe6',
    accent: '#b4531f',
    secondaryAccent: '#be185d',
    actionAccent: '#15803d',
    text: '#1c1712',
  }),
  builtIn: true,
  updatedAt: 0,
});

export const OCEAN_PROFILE: UiProfile = Object.freeze({
  id: 'ocean',
  name: 'Ocean',
  colors: Object.freeze({
    primary: '#06202b',
    accent: '#38bdf8',
    secondaryAccent: '#f472b6',
    actionAccent: '#34d399',
    text: '#e6f4fb',
  }),
  builtIn: true,
  updatedAt: 0,
});

export const DUSK_PROFILE: UiProfile = Object.freeze({
  id: 'dusk',
  name: 'Dusk',
  colors: Object.freeze({
    primary: '#130f1f',
    accent: '#c4a1ff',
    secondaryAccent: '#f472b6',
    actionAccent: '#86efac',
    text: '#efe9fb',
  }),
  builtIn: true,
  updatedAt: 0,
});

/** Built-in, read-only color profiles, in selector order. Kinetic is the default. */
export const BUILT_IN_PROFILES: readonly UiProfile[] = Object.freeze([
  KINETIC_PROFILE,
  LANTERN_PROFILE,
  DAYLIGHT_PROFILE,
  OCEAN_PROFILE,
  DUSK_PROFILE,
]);

export const BUILT_IN_PROFILE_IDS: ReadonlySet<string> = new Set(
  BUILT_IN_PROFILES.map((profile) => profile.id),
);

const HEX_3_OR_6 = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;
const HEX_6 = /^#?([0-9a-f]{6})$/i;

/** Normalise `#abc` / `abc` / `#AABBCC` to lowercase `#rrggbb`; null if malformed. */
export function normalizeHex(raw: string): string | null {
  const match = HEX_3_OR_6.exec(raw.trim());
  if (!match) return null;
  let hex = (match[1] ?? '').toLowerCase();
  if (hex.length === 3) {
    hex = `${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
  }
  return `#${hex}`;
}

/** Like normalizeHex but accepts only complete 6-digit values (for live typing). */
export function normalizeHex6(raw: string): string | null {
  const match = HEX_6.exec(raw.trim());
  return match && match[1] ? `#${match[1].toLowerCase()}` : null;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export function hexToRgb(hex: string): Rgb {
  const normal = normalizeHex(hex) ?? '#000000';
  return {
    r: Number.parseInt(normal.slice(1, 3), 16),
    g: Number.parseInt(normal.slice(3, 5), 16),
    b: Number.parseInt(normal.slice(5, 7), 16),
  };
}

function channel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((v) => channel(v).toString(16).padStart(2, '0')).join('')}`;
}

/** Mix color `a` toward color `b` by `amount` (0 = a, 1 = b). */
export function mix(a: string, b: string, amount: number): string {
  const from = hexToRgb(a);
  const to = hexToRgb(b);
  const t = Math.min(1, Math.max(0, amount));
  return rgbToHex({
    r: from.r + (to.r - from.r) * t,
    g: from.g + (to.g - from.g) * t,
    b: from.b + (to.b - from.b) * t,
  });
}

/** `r, g, b` triple for use inside `rgba(var(--token), alpha)`. */
export function rgbTriplet(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `${r}, ${g}, ${b}`;
}

export function withAlpha(hex: string, alpha: number): string {
  const { r, g, b } = hexToRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** WCAG 2.x relative luminance. */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linear = [r, g, b].map((value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/** WCAG contrast ratio between two colors (1–21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function pickOnAccent(accent: string): string {
  const dark = '#07111e';
  const light = '#ffffff';
  return contrastRatio(accent, dark) >= contrastRatio(accent, light) ? dark : light;
}

/**
 * Pure derivation of every CSS custom property that depends on a color profile.
 * Defaults (the Kinetic profile) also live in `styles/tokens.css` for first paint.
 */
export function deriveThemeTokens(colors: UiColors): Record<string, string> {
  const { primary: p, accent: a, secondaryAccent: s, actionAccent: act, text: t } = colors;
  const light = isLightPrimary(p);
  const panel = mix(p, t, 0.05);
  const red = light ? '#b5382a' : '#e29b88';
  const teal = light ? '#0e6b8a' : '#8fc4dd';
  const green = light ? '#18794e' : '#8fe0b4';
  const purple = light ? '#6b42a3' : '#b99bd9';
  return {
    // Raw roles
    '--color-primary': p,
    '--color-accent': a,
    '--color-secondary': s,
    '--color-action': act,
    '--color-text': t,

    // Surfaces
    '--bg': p,
    '--bg-rgb': rgbTriplet(p),
    '--bg-elevated': mix(p, t, 0.03),
    '--panel': panel,
    '--panel-2': mix(p, t, 0.08),
    '--panel-rgb': rgbTriplet(panel),
    '--surface-sunken': light ? mix(p, '#000000', 0.05) : mix(p, '#000000', 0.28),

    // Text
    '--ink': t,
    '--ink-rgb': rgbTriplet(t),
    '--ink-dim': mix(t, p, light ? 0.2 : 0.26),
    '--ink-faint': mix(t, p, light ? 0.3 : 0.44),

    // Primary accent family (cyan in Kinetic, amber in Lantern)
    '--amber': a,
    '--accent-rgb': rgbTriplet(a),
    '--amber-strong': mix(a, t, 0.35),
    '--amber-soft': withAlpha(a, light ? 0.14 : 0.15),
    '--amber-line': withAlpha(a, light ? 0.38 : 0.4),
    '--on-accent': pickOnAccent(a),

    // Secondary accent family (magenta in Kinetic — alerts, badges, sleep/end)
    '--secondary': s,
    '--secondary-rgb': rgbTriplet(s),
    '--secondary-strong': mix(s, t, 0.3),
    '--secondary-soft': withAlpha(s, light ? 0.14 : 0.16),
    '--secondary-line': withAlpha(s, light ? 0.4 : 0.42),
    '--on-secondary': pickOnAccent(s),

    // Action accent family (lime in Kinetic — primary CTA, cash, go/send)
    '--action': act,
    '--action-rgb': rgbTriplet(act),
    '--action-strong': mix(act, t, 0.28),
    '--action-soft': withAlpha(act, light ? 0.14 : 0.15),
    '--action-line': withAlpha(act, light ? 0.4 : 0.44),
    '--on-action': pickOnAccent(act),

    // Lines and elevation
    '--line': withAlpha(t, light ? 0.16 : 0.18),
    '--line-strong': withAlpha(t, light ? 0.28 : 0.3),
    '--shadow': light
      ? `0 18px 44px ${withAlpha(t, 0.14)}`
      : `0 24px 60px ${withAlpha(mix(p, '#000000', 0.6), 0.52)}`,
    '--shadow-sm': light
      ? `0 8px 20px ${withAlpha(t, 0.1)}`
      : `0 10px 28px ${withAlpha(mix(p, '#000000', 0.6), 0.4)}`,
    '--overlay': light ? withAlpha(t, 0.42) : 'rgba(4, 8, 22, 0.76)',

    // Semantic colors (adapted for light vs. dark primaries)
    '--teal': teal,
    '--teal-soft': withAlpha(teal, light ? 0.1 : 0.08),
    '--teal-line': withAlpha(teal, 0.32),
    '--green': green,
    '--green-soft': withAlpha(green, 0.1),
    '--red': red,
    '--red-rgb': rgbTriplet(red),
    '--red-soft': withAlpha(red, 0.1),
    '--red-line': withAlpha(red, 0.35),
    '--purple': purple,

    // Decorative city backdrop (CityBackdrop SVG)
    '--bd-sky-0': mix(p, '#000000', 0.35),
    '--bd-sky-1': mix(p, a, 0.05),
    '--bd-sky-2': mix(p, a, 0.15),
    '--bd-sky-3': mix(p, a, 0.3),
    '--bd-sky-4': mix(p, a, 0.13),
    '--bd-glow-0': mix(a, '#ffffff', 0.55),
    '--bd-glow-1': mix(a, '#ffffff', 0.15),
    '--bd-glow-2': a,
    '--bd-sun': mix(a, '#ffffff', 0.7),
    '--bd-bld-far': mix(p, a, 0.14),
    '--bd-bld-mid': mix(p, a, 0.07),
    '--bd-bld-near': mix(p, '#000000', 0.45),
    '--bd-tower': mix(p, '#000000', 0.28),
    '--bd-window': mix(a, '#ffffff', 0.22),
    '--bd-window-2': mix(a, '#ffffff', 0.42),
    '--bd-lantern': mix(a, '#ffffff', 0.78),
    '--bd-ground-0': mix(p, '#000000', 0.4),
    '--bd-ground-1': mix(p, '#000000', 0.62),
    '--bd-ground-2': mix(p, '#000000', 0.8),
    '--bd-star': t,
  };
}

/**
 * Effective colors for the UI: normally the profile colors, but when
 * `useLocationAccent` is on and a valid location accent is available, the
 * location color replaces the profile's Accent role (other roles stay put).
 */
export function resolveUiColors(
  colors: UiColors,
  locationAccent: string | null | undefined,
  useLocationAccent: boolean,
): UiColors {
  if (!useLocationAccent || !locationAccent) return colors;
  const accent = normalizeHex(locationAccent);
  return accent ? { ...colors, accent } : colors;
}

/** Apply a color profile's derived tokens to the document root immediately. */
export function applyThemeToDocument(
  colors: UiColors,
  root: HTMLElement = document.documentElement,
): void {
  const tokens = deriveThemeTokens(colors);
  root.style.colorScheme = isLightPrimary(colors.primary) ? 'light' : 'dark';
  for (const [name, value] of Object.entries(tokens)) {
    root.style.setProperty(name, value);
  }
}
