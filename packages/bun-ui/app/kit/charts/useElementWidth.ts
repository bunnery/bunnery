/**
 * An element's width in CSS pixels, followed as it resizes (layout PR 7),
 * so a chart draws in real pixels: its text keeps its size and its bars
 * their width, where a stretched viewBox would distort both. `fallback`
 * until the first measurement, and where `ResizeObserver` is missing.
 */
import type { RefObject } from "react";
import { useEffect, useState } from "react";

/** See the module's description. */
export function useElementWidth(
  ref: RefObject<HTMLElement | null>,
  fallback: number,
): number {
  const [width, setWidth] = useState(fallback);
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof ResizeObserver === "undefined") return;
    const measure = () => {
      const measured = Math.round(element.getBoundingClientRect().width);
      if (measured > 0) setWidth(measured);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}
