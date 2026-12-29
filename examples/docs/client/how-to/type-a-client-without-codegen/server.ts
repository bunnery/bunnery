import {
  BunHttpAdapter,
  defineRoutes,
  reply,
  returns,
  validate,
} from "@bunnery/common";
import { z } from "zod";

export interface Loaf {
  id: number;
  name: string;
  bakedAt: Date;
}
const loaves: Loaf[] = [
  { id: 1, name: "rye", bakedAt: new Date("2026-12-27T05:00Z") },
];

// The routes, as data: their types are what the client reads.
export const bakery = defineRoutes("/loaves", (r) => ({
  getLoaf: r.get(
    "/:id",
    validate({ params: z.object({ id: z.coerce.number() }) }),
    returns((req) => {
      const loaf = loaves.find((one) => one.id === req.params.id);
      if (!loaf) return reply(404, { code: "NO_SUCH_LOAF" as const });
      return loaf;
    }),
  ),
  addLoaf: r.post(
    "/",
    validate({ body: z.object({ name: z.string().min(1) }) }),
    returns((req) => {
      const loaf = {
        id: loaves.length + 1,
        name: req.body.name,
        bakedAt: new Date(),
      };
      loaves.push(loaf);
      return reply(201, loaf);
    }),
  ),
}));

export const app = new BunHttpAdapter();
app.use(bakery.mount, bakery.router);
