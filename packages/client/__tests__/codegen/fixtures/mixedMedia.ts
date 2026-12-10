/**
 * A route whose 200 declares bodies of three kinds (JSON, CSV and a PNG),
 * for `responseMedia.test.ts`: the generated schema modules check the body
 * by the media type that arrives. `?as=` picks the answer, declared or not:
 * the declared JSON, a JSON body that drifted from it (`id` a number), the
 * CSV, the PNG, and an HTML page the route never declared.
 */
import { Buffer } from "node:buffer";
import { BunRouter, validate } from "@bunnery/common";
import { z } from "zod";

export const Report = z.object({ id: z.string(), total: z.number() });

/** The router serving `GET /report`. */
export function buildRouter(): BunRouter {
  const app = new BunRouter();
  app.get(
    "/report",
    validate(
      {
        query: z.object({
          as: z.enum(["json", "drift", "csv", "png", "html"]),
        }),
      },
      {
        responses: {
          200: {
            content: {
              "application/json": Report,
              "text/csv": z.string(),
              "image/png": z.string(),
            },
          },
        },
      },
    ),
    (req, res) => {
      switch (req.query.as) {
        case "json":
          return res.json({ id: "r1", total: 3 });
        case "drift":
          // Sent as text, past the declared type: the drift a check catches.
          return res
            .type("application/json")
            .send(JSON.stringify({ id: 1, total: 3 }));
        case "csv":
          return res.type("text/csv").send("id,total\nr1,3");
        case "png":
          return res
            .type("image/png")
            .send(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        default:
          return res.type("text/html").send("<p>r1</p>");
      }
    },
  );
  return app;
}

export const app = buildRouter();
