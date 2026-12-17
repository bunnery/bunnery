/**
 * The shop that the `06-typed-client` examples call: some routes behind
 * `encryptedRoute()`, and one in plain text. A helper, not an example.
 *
 * Its default export is what `bun-client generate --module` reads, so the
 * committed `api.gen.ts` beside it comes from this very file. It marks the
 * encrypted routes `encrypted: true`. From `examples/encryption`:
 *
 * ```bash
 * bun run gen:client     # write api.gen.ts again
 * bun run check:client   # exit 1 when it is stale
 * ```
 */
import { BunRouter, validate } from "@bunnery/common";
import { sse } from "@bunnery/common/sse";
import { encryptedRoute } from "@bunnery/encryption/http";
import { z } from "zod";
import { decryptor } from "../../shared/app";

const Note = z.object({ text: z.string() });
/** What a refused payment is answered with. */
const Problem = z.object({
  code: z.literal("CARD_REFUSED"),
  reason: z.string(),
});
/** The events of a payment. */
const Progress = sse({ step: z.object({ name: z.string() }) });

/** The shop's routes. */
export function createShop(): BunRouter {
  const router = new BunRouter();

  // In plain text: it is before `encryptedRoute()`.
  router.post(
    "/search",
    validate({ body: Note }, { responses: { 200: Note } }),
    (req, res) => void res.json({ text: req.body.text }),
  );

  router.use(encryptedRoute(decryptor)); // every route below
  router.post(
    "/payments/:id",
    validate(
      {
        params: z.object({ id: z.string() }),
        body: z.object({ card: z.string().min(4) }),
      },
      {
        responses: {
          200: z.object({ id: z.string(), last4: z.string() }),
          402: Problem,
        },
      },
    ),
    (req, res) => {
      const { card } = req.body;
      if (card === "0000")
        res
          .status(402)
          .json({ code: "CARD_REFUSED", reason: "marker-of-a-reason" });
      else res.json({ id: req.params.id, last4: card.slice(-4) });
    },
  );
  router.get(
    "/payments/:id/events",
    validate(
      { params: z.object({ id: z.string() }) },
      { responses: { 200: Progress } },
    ),
    async (req, res) => {
      const stream = res.sse({ contract: Progress });
      for (const name of ["marker-started", "marker-done"])
        await stream.send({ event: "step", data: { name } });
      stream.close();
    },
  );
  return router;
}

export default createShop;
