/** A Nest application on @bunnery/nest's adapter (`../nest-app.ts`). */
import { startNest } from "../nest-app";
import { ROUTES, serve } from "../shared";

export async function start(): Promise<number> {
  return await startNest(ROUTES);
}

if (import.meta.main) {
  await serve(start);
}
