import type { ReactNode, SVGProps } from 'react';

/**
 * Home hub line-icon set, mirroring the paths used by the Home Hub mockup.
 * Sizing and color are controlled by the surrounding CSS (currentColor).
 */
const ICONS = {
  heart: <path d="M12 20s-7-4.3-7-9.5A4 4 0 0 1 12 8a4 4 0 0 1 7 2.5C19 15.7 12 20 12 20z" />,
  star: <path d="M12 4l2.2 5 5.3.5-4 3.6 1.2 5.2L12 15.6 7.3 18.3l1.2-5.2-4-3.6 5.3-.5z" />,
  wallet: (
    <>
      <rect x="3.5" y="6.5" width="17" height="12" rx="2.5" />
      <path d="M15.5 12.5h3" />
    </>
  ),
  people: (
    <>
      <circle cx="9" cy="9" r="3" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <circle cx="17" cy="10" r="2.2" />
    </>
  ),
  cloud: <path d="M7 17h10a4 4 0 0 0 .8-7.9A5.5 5.5 0 0 0 7 8.6 4.2 4.2 0 0 0 7 17z" />,
  sliders: (
    <>
      <path d="M5 7h14M5 12h14M5 17h14" />
      <circle cx="9" cy="7" r="2" />
      <circle cx="15" cy="12" r="2" />
      <circle cx="11" cy="17" r="2" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="3.5" />
      <path d="M10.5 12.5L19 4M15.5 7.5l3 3M18 5l2 2" />
    </>
  ),
  rotate: <path d="M19 12a7 7 0 1 1-2-4.9M19 5v4h-4" />,
  bookmark: <path d="M7 4h10v16l-5-3.5L7 20z" />,
  home: (
    <>
      <path d="M3.5 11.5L12 4l8.5 7.5" />
      <path d="M6 10v9.5h12V10" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  folder: (
    <path d="M3.5 7.5A2 2 0 0 1 5.5 5.5h4l2 2.2h6.9a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z" />
  ),
  trash: <path d="M5 7h14M9 7V5h6v2M7 7l1 12h8l1-12" />,
  search: (
    <>
      <circle cx="11" cy="11" r="5.5" />
      <path d="M15.5 15.5L19 19" />
    </>
  ),
  play: <path d="M8 5l11 7-11 7z" />,
  pin: (
    <>
      <path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z" />
      <circle cx="12" cy="11" r="2.2" />
    </>
  ),
  book: (
    <>
      <path d="M5 5.5A2 2 0 0 1 7 4h12v15H7a2 2 0 0 0-2 2z" />
      <path d="M5 6v13" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  // Phone app icons.
  calendar: (
    <>
      <rect x="4" y="5.5" width="16" height="14.5" rx="2.5" />
      <path d="M4 10h16M8 3.5v4M16 3.5v4" />
    </>
  ),
  inspector: (
    <>
      <path d="M4 7h9M18 7h2M4 12h3M12 12h8M4 17h8M17 17h3" />
      <circle cx="15.5" cy="7" r="2" />
      <circle cx="9.5" cy="12" r="2" />
      <circle cx="14.5" cy="17" r="2" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3.1" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1.03 1.56V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.98 19.35a1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.7 1.7 0 0 0 .34-1.87 1.7 1.7 0 0 0-1.56-1.03H3a2 2 0 1 1 0-4h.09a1.7 1.7 0 0 0 1.56-1.02 1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1.03-1.56V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9c.14.6.67 1.02 1.3 1.03H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.56 1.03z" />
    </>
  ),
  saves: (
    <>
      <path d="M4.5 7.5A2.5 2.5 0 0 1 7 5h6.6a2.5 2.5 0 0 1 1.77.73l1.9 1.9c.47.47.73 1.1.73 1.77V17a2.5 2.5 0 0 1-2.5 2.5H7A2.5 2.5 0 0 1 4.5 17z" />
      <path d="M8.5 5v4.2h6V5" />
      <path d="M8.5 19.5v-5.7h7v5.7" />
    </>
  ),
  profile: (
    <>
      <circle cx="12" cy="8.4" r="3.6" />
      <path d="M4.8 20.2a7.2 7.2 0 0 1 14.4 0" />
    </>
  ),
  contacts: (
    <>
      <circle cx="9" cy="8.6" r="2.9" />
      <path d="M3.4 19.4a5.6 5.6 0 0 1 11.2 0" />
      <circle cx="16.6" cy="9.4" r="2.3" />
      <path d="M15.2 14.6a4.7 4.7 0 0 1 5.4 4.6" />
    </>
  ),
  locations: (
    <>
      <path d="M12 21s6.5-5.5 6.5-10.7A6.5 6.5 0 0 0 5.5 10.3C5.5 15.5 12 21 12 21z" />
      <circle cx="12" cy="10.3" r="2.3" />
    </>
  ),
  messaging: (
    <>
      <path d="M4.5 6.8A2.8 2.8 0 0 1 7.3 4h9.4a2.8 2.8 0 0 1 2.8 2.8v6.4a2.8 2.8 0 0 1-2.8 2.8h-5.1L7.4 19.6v-3.6h-.1a2.8 2.8 0 0 1-2.8-2.8z" />
      <path d="M8.6 9.2h6.8M8.6 12h4.4" />
    </>
  ),
  menu: <path d="M5 7h14M5 12h14M5 17h14" />,
} satisfies Record<string, ReactNode>;

export type HubIconName = keyof typeof ICONS;

interface HubIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  name: HubIconName;
  size?: number;
}

export function HubIcon({ name, size = 18, ...rest }: HubIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {ICONS[name]}
    </svg>
  );
}
