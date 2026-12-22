import type { ReactNode, SVGProps } from 'react';
import type { PlaceIconId } from '@/city/city';

interface PlaceIconProps extends Omit<SVGProps<SVGSVGElement>, 'children'> {
  icon: PlaceIconId;
  size?: number;
}

/** Minimal line glyphs for the selectable per-place icon palette (24px grid). */
function glyph(icon: PlaceIconId): ReactNode {
  switch (icon) {
    case 'pin':
      return (
        <>
          <path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z" />
          <circle cx="12" cy="10" r="2.5" />
        </>
      );
    case 'home':
      return (
        <>
          <path d="M4 11.5 12 4l8 7.5" />
          <path d="M6 10v9h12v-9" />
          <path d="M10 19v-5h4v5" />
        </>
      );
    case 'coffee':
      return (
        <>
          <path d="M5 9h11v5.5a4.5 4.5 0 0 1-4.5 4.5h-2A4.5 4.5 0 0 1 5 14.5z" />
          <path d="M16 10h1.5a2.5 2.5 0 0 1 0 5H16" />
          <path d="M8 5.5c0-1 .8-1 .8-2M12 5.5c0-1 .8-1 .8-2" />
        </>
      );
    case 'diner':
      return (
        <>
          <path d="M6 3v5a3 3 0 0 0 6 0V3M9 11v10" />
          <path d="M17 21V3c1.8 1.5 2.5 4 2.5 6.5V12H17" />
        </>
      );
    case 'book':
      return (
        <>
          <path d="M12 6.5C10.5 5 7.5 4.5 4 5v13c3.5-.5 6.5 0 8 1.5 1.5-1.5 4.5-2 8-1.5V5c-3.5-.5-6.5 0-8 1.5z" />
          <path d="M12 6.5v13" />
        </>
      );
    case 'park':
      return (
        <>
          <path d="M12 3a5 5 0 0 0-4.5 7 4 4 0 0 0 3 6.5h3a4 4 0 0 0 3-6.5A5 5 0 0 0 12 3z" />
          <path d="M12 16.5V21M12 21l-2.5-2M12 21l2.5-2" />
        </>
      );
    case 'street':
      return (
        <>
          <path d="M12 21V4" />
          <path d="M5 7h11l2 2-2 2H5z" />
          <path d="M19 14H8l-2 2 2 2h11z" />
        </>
      );
    case 'drink':
      return (
        <>
          <path d="M4 4h16l-8 9z" />
          <path d="M12 13v7M8 20h8" />
        </>
      );
    case 'gym':
      return (
        <>
          <path d="M6 9v6M3.5 10v4M18 9v6M20.5 10v4M6 12h12" />
        </>
      );
    case 'office':
      return (
        <>
          <rect x="4" y="8" width="16" height="11" rx="2" />
          <path d="M9 8V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M4 13h16" />
        </>
      );
    case 'classroom':
      return (
        <>
          <path d="M3 9l9-4 9 4-9 4z" />
          <path d="M7 11.5V16c0 1.5 2.2 2.5 5 2.5s5-1 5-2.5v-4.5" />
          <path d="M21 9v5" />
        </>
      );
    case 'market':
      return (
        <>
          <path d="M4 10h16l-1.5 8h-13z" />
          <path d="M8 10l3-6M16 10l-3-6" />
        </>
      );
    case 'music':
      return (
        <>
          <path d="M9 18V6l10-2v12" />
          <circle cx="7" cy="18" r="2" />
          <circle cx="17" cy="16" r="2" />
        </>
      );
    case 'star':
      return <path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z" />;
    case 'heart':
      return <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />;
    case 'shop':
      return (
        <>
          <path d="M5 8h14l-1 12H6z" />
          <path d="M9 8V6a3 3 0 0 1 6 0v2" />
        </>
      );
  }
}

export function PlaceIcon({ icon, size = 18, ...rest }: PlaceIconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...rest}
    >
      {glyph(icon)}
    </svg>
  );
}
