/** A response's init, set field by field as a handler runs. */
export interface Init {
  status?: number;
  statusText?: string;
  headers?: Headers;
}
export function read(o: Init, i: number): number {
  return (
    (o.status ?? 200) + (o.statusText?.length ?? 0) + (o.headers ? 1 : 0) + i
  );
}
