/** A response's init, handed to `new Response()`. */
export interface Init {
  status: number | undefined;
  statusText: string | undefined;
  headers: Headers | undefined;
}
export function read(o: Init, i: number): number {
  return (
    (o.status ?? 200) + (o.statusText?.length ?? 0) + (o.headers ? 1 : 0) + i
  );
}
