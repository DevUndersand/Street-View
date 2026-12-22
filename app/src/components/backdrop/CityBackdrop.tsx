import styles from './CityBackdrop.module.css';

/** Far skyline buildings: [x, y, width, height] on a 1600×900 canvas. */
const FAR: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 512, 96, 200],
  [102, 468, 72, 244],
  [180, 504, 110, 208],
  [296, 446, 62, 266],
  [364, 496, 118, 216],
  [488, 462, 82, 250],
  [576, 512, 98, 200],
  [680, 432, 58, 280],
  [744, 492, 128, 220],
  [878, 470, 70, 242],
  [954, 452, 88, 260],
  [1048, 500, 116, 212],
  [1170, 462, 78, 250],
  [1254, 486, 110, 226],
  [1370, 440, 66, 272],
  [1442, 502, 158, 210],
];

/** Mid-distance blocks that carry the lit-window patterns. */
const MID_A: ReadonlyArray<readonly [number, number, number, number]> = [
  [24, 588, 132, 320],
  [262, 604, 96, 300],
  [470, 640, 150, 270],
  [721, 612, 126, 300],
  [983, 596, 104, 310],
  [1292, 578, 140, 330],
];

const MID_B: ReadonlyArray<readonly [number, number, number, number]> = [
  [170, 628, 78, 280],
  [376, 590, 80, 320],
  [640, 654, 66, 250],
  [866, 626, 100, 290],
  [1104, 640, 170, 270],
  [1450, 610, 130, 300],
];

/** Near, almost-black rooftops framing the bottom edge. */
const NEAR: ReadonlyArray<readonly [number, number, number, number]> = [
  [-20, 742, 190, 180],
  [140, 786, 120, 140],
  [530, 764, 180, 160],
  [900, 792, 150, 130],
  [1210, 752, 210, 170],
  [1490, 728, 140, 200],
];

/** Street lamps along the bottom: [x, y, glowRadius]. */
const LAMPS: ReadonlyArray<readonly [number, number, number]> = [
  [330, 842, 78],
  [690, 868, 64],
  [1075, 850, 84],
  [1420, 872, 60],
];

/** Sparse stars: [x, y, radius, opacity]. */
const STARS: ReadonlyArray<readonly [number, number, number, number]> = [
  [210, 96, 1.3, 0.7],
  [420, 60, 1, 0.45],
  [530, 150, 1.5, 0.6],
  [760, 92, 1.1, 0.5],
  [905, 48, 1.4, 0.65],
  [1010, 132, 1, 0.4],
  [1230, 70, 1.2, 0.55],
  [1360, 150, 1.5, 0.5],
  [1490, 92, 1, 0.45],
  [640, 220, 1, 0.3],
  [1180, 210, 1.1, 0.35],
  [310, 230, 1, 0.3],
];

/**
 * Atmospheric city backdrop for the Main Menu: layered skylines with lit windows,
 * a lantern tower and street lamps. Every color comes from the active UI color
 * profile's `--bd-*` tokens, so changing profiles re-tints the scene live.
 * Purely decorative (aria-hidden).
 */
export function CityBackdrop() {
  return (
    <svg
      className={styles.scene}
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id="sv-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--bd-sky-0)' }} />
          <stop offset="0.34" style={{ stopColor: 'var(--bd-sky-1)' }} />
          <stop offset="0.62" style={{ stopColor: 'var(--bd-sky-2)' }} />
          <stop offset="0.82" style={{ stopColor: 'var(--bd-sky-3)' }} />
          <stop offset="1" style={{ stopColor: 'var(--bd-sky-4)' }} />
        </linearGradient>
        <radialGradient id="sv-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0" style={{ stopColor: 'var(--bd-glow-0)' }} stopOpacity="0.9" />
          <stop offset="0.2" style={{ stopColor: 'var(--bd-glow-1)' }} stopOpacity="0.55" />
          <stop offset="0.52" style={{ stopColor: 'var(--bd-glow-2)' }} stopOpacity="0.18" />
          <stop offset="1" style={{ stopColor: 'var(--bd-glow-2)' }} stopOpacity="0" />
        </radialGradient>
        <radialGradient id="sv-lamp" cx="50%" cy="50%" r="50%">
          <stop offset="0" style={{ stopColor: 'var(--bd-glow-0)' }} stopOpacity="0.95" />
          <stop offset="0.3" style={{ stopColor: 'var(--bd-glow-2)' }} stopOpacity="0.4" />
          <stop offset="1" style={{ stopColor: 'var(--bd-glow-2)' }} stopOpacity="0" />
        </radialGradient>
        <linearGradient id="sv-haze" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--teal)' }} stopOpacity="0" />
          <stop offset="0.55" style={{ stopColor: 'var(--teal)' }} stopOpacity="0.1" />
          <stop offset="1" style={{ stopColor: 'var(--teal)' }} stopOpacity="0" />
        </linearGradient>
        <linearGradient id="sv-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--bd-ground-0)' }} stopOpacity="0.2" />
          <stop offset="0.5" style={{ stopColor: 'var(--bd-ground-1)' }} stopOpacity="0.85" />
          <stop offset="1" style={{ stopColor: 'var(--bd-ground-2)' }} />
        </linearGradient>
        <pattern id="sv-win-a" width="46" height="54" patternUnits="userSpaceOnUse">
          <rect x="8" y="10" width="7" height="9" fill="var(--bd-window)" opacity="0.5" />
          <rect x="24" y="10" width="7" height="9" fill="var(--bd-window)" opacity="0.12" />
          <rect x="8" y="30" width="7" height="9" fill="var(--bd-window)" opacity="0.14" />
          <rect x="24" y="30" width="7" height="9" fill="var(--bd-window)" opacity="0.56" />
        </pattern>
        <pattern id="sv-win-b" width="34" height="40" patternUnits="userSpaceOnUse">
          <rect x="6" y="8" width="5" height="8" fill="var(--bd-window-2)" opacity="0.66" />
          <rect x="18" y="8" width="5" height="8" fill="var(--bd-window-2)" opacity="0.1" />
          <rect x="6" y="24" width="5" height="8" fill="var(--bd-window-2)" opacity="0.18" />
          <rect x="18" y="24" width="5" height="8" fill="var(--bd-window-2)" opacity="0.58" />
        </pattern>
      </defs>

      <rect width="1600" height="900" fill="url(#sv-sky)" />

      <g fill="var(--bd-star)">
        {STARS.map(([x, y, r, o], i) => (
          <circle key={i} cx={x} cy={y} r={r} opacity={o} />
        ))}
      </g>

      {/* Low glow on the horizon, right of centre */}
      <circle cx="1110" cy="640" r="440" fill="url(#sv-glow)" />
      <circle cx="1110" cy="636" r="46" fill="var(--bd-sun)" opacity="0.88" />

      {/* Far skyline */}
      <g fill="var(--bd-bld-far)">
        {FAR.map(([x, y, w, h], i) => (
          <rect key={i} x={x} y={y} width={w} height={h} />
        ))}
        <rect x="324" y="414" width="4" height="34" />
        <rect x="706" y="398" width="4" height="36" />
        <rect x="1400" y="408" width="4" height="34" />
      </g>

      <rect y="560" width="1600" height="150" fill="url(#sv-haze)" />

      {/* Mid-distance skyline with window patterns */}
      <g fill="var(--bd-bld-mid)">
        {MID_A.map(([x, y, w, h], i) => (
          <rect key={i} x={x} y={y} width={w} height={h} />
        ))}
        {MID_B.map(([x, y, w, h], i) => (
          <rect key={`b${i}`} x={x} y={y} width={w} height={h} />
        ))}
      </g>
      <g>
        {MID_A.map(([x, y, w, h], i) => (
          <rect key={i} x={x + 6} y={y + 14} width={w - 12} height={h - 14} fill="url(#sv-win-a)" />
        ))}
        {MID_B.map(([x, y, w, h], i) => (
          <rect
            key={`b${i}`}
            x={x + 5}
            y={y + 12}
            width={w - 10}
            height={h - 12}
            fill="url(#sv-win-b)"
          />
        ))}
      </g>

      {/* Lantern tower: a slender silhouette with a glowing lantern head */}
      <g fill="var(--bd-tower)">
        <rect x="1088" y="396" width="44" height="420" />
        <rect x="1076" y="408" width="68" height="12" rx="3" />
        <rect x="1098" y="352" width="24" height="50" />
        <polygon points="1096,352 1124,352 1110,318" />
      </g>
      <circle className={styles.pulse} cx="1110" cy="374" r="96" fill="url(#sv-lamp)" />
      <rect
        x="1103"
        y="360"
        width="14"
        height="20"
        rx="3"
        fill="var(--bd-lantern)"
        opacity="0.95"
      />
      <rect x="1101" y="356" width="18" height="4" rx="1.5" fill="var(--bd-tower)" />
      <rect x="1101" y="380" width="18" height="4" rx="1.5" fill="var(--bd-tower)" />

      {/* Near rooftops */}
      <g fill="var(--bd-bld-near)">
        {NEAR.map(([x, y, w, h], i) => (
          <rect key={i} x={x} y={y} width={w} height={h} />
        ))}
      </g>
      <g fill="var(--bd-window)" opacity="0.5">
        <rect x="56" y="772" width="10" height="7" />
        <rect x="90" y="800" width="10" height="7" />
        <rect x="566" y="792" width="9" height="7" />
        <rect x="612" y="818" width="9" height="7" />
        <rect x="1240" y="784" width="10" height="7" />
        <rect x="1296" y="812" width="10" height="7" />
        <rect x="1524" y="760" width="9" height="7" />
      </g>

      {/* Ground fade and street lamps */}
      <rect y="690" width="1600" height="210" fill="url(#sv-ground)" />
      <g>
        {LAMPS.map(([x, y, r], i) => (
          <g key={i}>
            <circle cx={x} cy={y} r={r} fill="url(#sv-lamp)" opacity="0.75" />
            <circle cx={x} cy={y} r="3.2" fill="var(--bd-lantern)" />
          </g>
        ))}
      </g>
    </svg>
  );
}
