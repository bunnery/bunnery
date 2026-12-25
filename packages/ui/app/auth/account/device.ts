/**
 * A device's browser and system, read from the `User-Agent` a session
 * recorded, for the sessions page ("Firefox on Linux"). Proper names, so
 * not translated; `null` for either part that cannot be told. Order matters:
 * Edge and Opera say "Chrome" too, and every Chrome says "Safari", so
 * Safari is the last tried.
 */

/** The browser and system a `User-Agent` names. */
export interface Device {
  /** The browser's name, or `null`. */
  readonly browser: string | null;
  /** The system's name, or `null`. */
  readonly system: string | null;
}

/** Browsers by the token that names them, most specific first. */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/\bEdg(?:e|A|iOS)?\//, "Edge"],
  [/\b(?:OPR|Opera)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(?:Firefox|FxiOS)\//, "Firefox"],
  [/\b(?:Chrome|CriOS|HeadlessChrome)\//, "Chrome"],
  [/\bSafari\//, "Safari"],
];

/** Systems by the token that names them, most specific first. */
const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bWindows\b/, "Windows"],
  [/\bMac OS X\b|\bMacintosh\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];

/** The device `userAgent` names; see the module comment. */
export function deviceOf(userAgent: string | null | undefined): Device {
  const text = userAgent ?? "";
  const browser = BROWSERS.find(([token]) => token.test(text))?.[1] ?? null;
  const system = SYSTEMS.find(([token]) => token.test(text))?.[1] ?? null;
  return { browser, system };
}
