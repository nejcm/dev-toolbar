import type { ReactNode } from "react";

/**
 * The playground's own bar icons. Each `<svg>` needs a `viewBox`: `Glyph` clamps its child's size,
 * and without one the icon is clipped instead of scaled.
 */

const stroke = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const delayIcon: ReactNode = (
  <svg {...stroke}>
    <circle cx="8" cy="8" r="6" />
    <path d="M8 4.5V8l2.5 1.5" />
  </svg>
);

const jankIcon: ReactNode = (
  <svg {...stroke}>
    <path d="M1.5 12 4 4l2.5 8L9 4l2.5 8L14 4" />
  </svg>
);

const fpsIcon: ReactNode = (
  <svg {...stroke}>
    <path d="M2 12a6 6 0 1 1 12 0" />
    <path d="M8 12l3-4" />
  </svg>
);

const memoryIcon: ReactNode = (
  <svg {...stroke}>
    <rect x="4" y="4" width="8" height="8" rx="1.5" />
    <path d="M6.5 1.5V4M9.5 1.5V4M6.5 12v2.5M9.5 12v2.5M1.5 6.5H4M1.5 9.5H4M12 6.5h2.5M12 9.5h2.5" />
  </svg>
);

const networkIcon: ReactNode = (
  <svg {...stroke}>
    <path d="M4 13V3M4 3 1.5 5.5M4 3l2.5 2.5M12 3v10M12 13l-2.5-2.5M12 13l2.5-2.5" />
  </svg>
);

const reactIcon: ReactNode = (
  <svg {...stroke}>
    <circle cx="8" cy="8" r="1.25" fill="currentColor" stroke="none" />
    <ellipse cx="8" cy="8" rx="6.5" ry="2.75" transform="rotate(30 8 8)" />
    <ellipse cx="8" cy="8" rx="6.5" ry="2.75" transform="rotate(-30 8 8)" />
  </svg>
);

const vitalsIcon: ReactNode = (
  <svg {...stroke}>
    <path d="M1.5 8.5h3L6 5l2.5 6L10 8h4.5" />
  </svg>
);

/** An id with no entry paints that metric's short label instead. */
export const METRIC_ICONS: Record<string, ReactNode> = {
  delay: delayIcon,
  fps: fpsIcon,
  jank: jankIcon,
  memory: memoryIcon,
  network: networkIcon,
  "react-profiler": reactIcon,
  "web-vitals": vitalsIcon,
};

export const FLAGS_ICON: ReactNode = (
  <svg {...stroke}>
    <path d="M4 14.5V2M4 2.5h8l-2 3 2 3H4" />
  </svg>
);

/** In the bar it replaces the word `Agent`, and the chip becomes `role="img"`. */
export const AGENT_ICON: ReactNode = (
  <svg {...stroke}>
    <rect x="2.5" y="5" width="11" height="8" rx="2" />
    <path d="M8 2v3" />
    <circle cx="5.75" cy="8.75" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="10.25" cy="8.75" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);

export const A11Y_ICON: ReactNode = (
  <svg {...stroke}>
    <circle cx="8" cy="2.75" r="1.5" />
    <path d="M2.5 6h11M8 6v4M8 10l-2.5 4.5M8 10l2.5 4.5" />
  </svg>
);

/**
 * A text glyph, kept beside the `<svg>` ones on purpose: the kit clamp matches element children
 * only, so a character keeps the font's own size. Wrap an oversized one in a `<span>` to clamp it.
 */
export const PROMOTED_FLAG_ICON: ReactNode = "◈";

export const OVERLAYS_ICON: ReactNode = (
  <svg {...stroke}>
    <path d="M8 1.5 14.5 5 8 8.5 1.5 5z" />
    <path d="M1.5 8 8 11.5 14.5 8" />
    <path d="M1.5 11 8 14.5 14.5 11" />
  </svg>
);

export const ENVIRONMENT_ICON: ReactNode = (
  <svg {...stroke}>
    <rect x="2" y="2.5" width="12" height="4.5" rx="1" />
    <rect x="2" y="9" width="12" height="4.5" rx="1" />
    <path d="M4.5 4.75h.01M4.5 11.25h.01" />
  </svg>
);

export const DIAGNOSTICS_ICON: ReactNode = (
  <svg {...stroke}>
    <circle cx="7" cy="7" r="4.5" />
    <path d="m10.5 10.5 4 4" />
  </svg>
);

export const THEME_ICON: ReactNode = (
  <svg {...stroke}>
    <path d="M8 1.5a6.5 6.5 0 1 0 0 13c1 0 1.5-.75 1.5-1.5 0-1.25-1-1.5-1-2.5S9.25 9 10.5 9H12a2.5 2.5 0 0 0 2.5-2.5C14.5 3.75 11.6 1.5 8 1.5z" />
    <circle cx="5" cy="7" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="8" cy="4.5" r="0.9" fill="currentColor" stroke="none" />
    <circle cx="11" cy="6" r="0.9" fill="currentColor" stroke="none" />
  </svg>
);
