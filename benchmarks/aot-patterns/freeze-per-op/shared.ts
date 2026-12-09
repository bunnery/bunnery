/** A record built per call and handed on read-only, as a merged ban is. */
export interface Ban {
  key: string;
  action: "ban" | "challenge";
  count: number;
  createdAt: number;
  expiresAt: number | null;
}
export const BANS: Ban[] = [
  { key: "a", action: "ban", count: 1, createdAt: 10, expiresAt: null },
  { key: "b", action: "challenge", count: 3, createdAt: 5, expiresAt: 99 },
  { key: "c", action: "ban", count: 2, createdAt: 7, expiresAt: 50 },
  { key: "d", action: "challenge", count: 9, createdAt: 1, expiresAt: 70 },
];
export function read(b: Ban): number {
  return (
    b.key.length +
    b.count +
    b.createdAt +
    (b.expiresAt ?? 0) +
    (b.action === "ban" ? 1 : 0)
  );
}
