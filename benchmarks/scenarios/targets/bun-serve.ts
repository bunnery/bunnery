/**
 * Bun's native `routes`, the floor: no framework. Its validated route parses
 * the body and query with the same zod schemas by hand.
 */
import {
  bump,
  HEADERS,
  ROUTES,
  serve,
  ValidatedBody,
  ValidatedQuery,
  validatedReply,
} from "../shared";

export function start(): number {
  const routes: Record<string, unknown> = {
    "/static": () => new Response("ok"),
    "/assets/*": () => new Response("ok"),
    "/user/:id": (req: Bun.BunRequest<"/user/:id">) =>
      new Response(req.params.id),
    "/mw/hit": (req: Bun.BunRequest) => {
      const r = req as unknown as { hits?: number };
      bump(r);
      bump(r);
      bump(r);
      return new Response(`mw:${r.hits}`);
    },
    "/async": async () => {
      await null;
      return new Response("ok");
    },
    "/headers": () => new Response("ok", { headers: HEADERS }),
    "/json": {
      POST: async (req: Bun.BunRequest) => {
        const body = (await req.json()) as { n: number };
        return Response.json({ ok: true, n: body.n });
      },
    },
    "/form": {
      POST: async (req: Bun.BunRequest) =>
        Response.json(
          Object.fromEntries(new URLSearchParams(await req.text())),
        ),
    },
    "/upload": {
      POST: async (req: Bun.BunRequest) => {
        const form = await req.formData();
        return Response.json({
          field: form.get("field"),
          size: (form.get("file") as File).size,
        });
      },
    },
    "/binary": {
      POST: async (req: Bun.BunRequest) =>
        Response.json({ size: (await req.arrayBuffer()).byteLength }),
    },
    "/text": {
      POST: async (req: Bun.BunRequest) =>
        Response.json({ length: (await req.text()).length }),
    },
    "/validated/:id": {
      POST: async (req: Bun.BunRequest<"/validated/:id">) => {
        const query = ValidatedQuery.safeParse(
          Object.fromEntries(new URL(req.url).searchParams),
        );
        let raw: unknown;
        try {
          raw = await req.json();
        } catch {
          return Response.json({ error: "invalid JSON" }, { status: 400 });
        }
        const body = ValidatedBody.safeParse(raw);
        if (!query.success || !body.success) {
          return Response.json(
            {
              issues: [
                ...(query.error?.issues ?? []),
                ...(body.error?.issues ?? []),
              ],
            },
            { status: 400 },
          );
        }
        return Response.json(
          validatedReply(req.params.id, query.data, body.data),
        );
      },
    },
  };
  for (let i = 0; i < ROUTES; i++) {
    routes[`/r${i}/:id`] = (req: Bun.BunRequest<"/r0/:id">) =>
      new Response(`r${i}:${req.params.id}`);
  }
  return Bun.serve({
    port: 0,
    routes: routes as Record<string, () => Response>,
    fetch: () => new Response("Not Found", { status: 404 }),
  }).port!;
}

if (import.meta.main) {
  await serve(start);
}
