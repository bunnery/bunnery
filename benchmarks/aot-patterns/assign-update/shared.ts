/** A response's init, updated from a caller's patch, as `res.option()` does. */
export interface Init {
  status: number | undefined;
  statusText: string | undefined;
  headers: Record<string, string> | undefined;
}
export const PATCHES: Partial<Init>[] = [
  { status: 201 },
  { statusText: "Created" },
  { status: 404, statusText: "Not Found" },
  { headers: { "x-a": "1" } },
];
/** What reading the response costs: status and reason. */
export function read(o: Init, i: number): number {
  return (
    (o.status ?? 200) + (o.statusText?.length ?? 0) + (o.headers ? 1 : 0) + i
  );
}
