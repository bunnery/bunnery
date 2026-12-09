/** Allowed origins, each an exact string or a pattern. */
export class Allowed {
  constructor(
    public readonly exact: string | null,
    public readonly suffix: string | null,
  ) {}
}
export const LIST: Allowed[] = [
  new Allowed("https://a.example", null),
  new Allowed(null, ".b.example"),
  new Allowed("https://c.example", null),
  new Allowed(null, ".d.example"),
];
export const PRIMARY = new Allowed("https://main.example", null);
export const ORIGINS = [
  "https://x.b.example",
  "https://c.example",
  "https://nope",
  "https://main.example",
];
/** One entry's test, also called directly for the primary origin. */
export function matches(origin: string, entry: Allowed): boolean {
  if (entry.exact !== null) return entry.exact === origin;
  return entry.suffix !== null && origin.endsWith(entry.suffix);
}
