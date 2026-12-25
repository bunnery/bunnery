/**
 * A QR code drawn as one SVG path from the kit's encoder (`../qr.ts`), dark
 * on white in both themes, since a camera reads that best, with a quiet zone
 * of four modules. It is an image with a name, so a screen reader hears what
 * it is for rather than its modules; the page beside it gives the same
 * content as text.
 */
import { useMemo } from "react";
import { encodeQr, qrPath } from "../qr";
import { cx } from "./classNames";

/** Props of {@link QrCode}. */
export interface QrCodeProps {
  /** What the code holds (an `otpauth://` address). At most 213 bytes. */
  value: string;
  /** Its name for a screen reader ("QR code for your authenticator app"). */
  label: string;
  /** Its width and height in CSS pixels. Default: 192. */
  size?: number;
  /** Extra class names. */
  className?: string;
}

/** The quiet zone, in modules, on each side. */
const MARGIN = 4;

/** See the module comment. */
export function QrCode({ value, label, size = 192, className }: QrCodeProps) {
  const matrix = useMemo(() => encodeQr(value), [value]);
  const side = matrix.size + MARGIN * 2;
  return (
    <svg
      role="img"
      aria-label={label}
      className={cx("qr-code", className)}
      viewBox={`0 0 ${side} ${side}`}
      width={size}
      height={size}
      shapeRendering="crispEdges"
    >
      <rect
        width={side}
        height={side}
        fill="#fff"
      />
      <path
        d={qrPath(matrix, MARGIN)}
        fill="#000"
      />
    </svg>
  );
}
