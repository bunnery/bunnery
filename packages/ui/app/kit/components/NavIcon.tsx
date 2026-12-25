/**
 * A line icon of the frame: the nav's section icons (each UI draws its own,
 * so a bundle carries only its UI's) and the frame's own (`AppNav`'s).
 * 24 × 24 strokes in `currentColor`, drawn here so no icon package reaches a
 * bundle. Decorative: the link or button carries the name.
 */

/** Props of {@link NavIcon}. */
export interface NavIconProps {
  /** The icon's SVG path data, in a 24 × 24 box. */
  path: string;
  /** Classes. Default: `"nav-icon"`. */
  className?: string;
  /** Whether it points along the reading direction (a chevron, an arrow): flipped in a right-to-left page. Default `false`. */
  mirror?: boolean;
}

/** See the module's description. */
export function NavIcon({ path, className, mirror = false }: NavIconProps) {
  return (
    <svg
      className={className ?? "nav-icon"}
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      data-mirror={mirror || undefined}
    >
      <path d={path} />
    </svg>
  );
}
