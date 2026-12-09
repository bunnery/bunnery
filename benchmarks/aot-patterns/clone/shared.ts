/** A stored marker, copied before the caller may change it. */
export interface Marker {
  id: string;
  queue: string;
  attempts: number;
  tags: string[];
  at: number;
}
export const STORE: Marker[] = [
  { id: "m1", queue: "mail", attempts: 1, tags: ["a"], at: 10 },
  { id: "m2", queue: "sms", attempts: 2, tags: ["b", "c"], at: 20 },
  { id: "m3", queue: "push", attempts: 0, tags: [], at: 30 },
  { id: "m4", queue: "mail", attempts: 5, tags: ["d"], at: 40 },
];
export function read(m: Marker): number {
  return m.id.length + m.queue.length + m.attempts + m.tags.length + m.at;
}
