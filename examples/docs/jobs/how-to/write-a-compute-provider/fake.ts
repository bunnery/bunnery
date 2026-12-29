import type { FakePlatform, FakeUnit } from "@bunnery/jobs/provider/testing";
import { fakePlatform } from "@bunnery/jobs/provider/testing";
import { z } from "zod";

// A stand-in for the platform's API, with real worker processes behind it.
const RunsBody = z.object({
  token: z.string(),
  count: z.number().int().min(1).max(10),
  args: z.array(z.string()),
  env: z.record(z.string(), z.string()).optional(),
  maxRuntimeSeconds: z.number().int().min(1).max(86_400),
});
const StopBody = z.object({ ids: z.array(z.string()) });
const STATES: Record<FakeUnit["state"], string> = {
  pending: "QUEUED",
  running: "RUNNING",
  exited: "STOPPED",
};

const authorized = (request: Request) =>
  /^Bearer \S+$/.test(request.headers.get("authorization") ?? "");
const refusal = (
  status: number,
  code: string,
  headers: Record<string, string> = {},
) => Response.json({ error: { code, message: code } }, { status, headers });
const refused = () => refusal(401, "InvalidToken");

export async function myComputeFake(): Promise<FakePlatform> {
  const bodies = new Map<string, string>();
  return await fakePlatform(
    {
      "POST /v1/pools/:pool/runs": async (request, state) => {
        if (!authorized(request)) return refused();
        const text = await request.text();
        const body = RunsBody.safeParse(JSON.parse(text));
        if (!body.success) return refusal(400, "InvalidParameter");
        const earlier = state.recall(body.data.token);
        if (earlier) {
          return bodies.get(body.data.token) === text
            ? Response.json({
                runs: earlier.map((unit) => ({ id: unit.handle })),
              })
            : refusal(409, "TokenReused");
        }
        bodies.set(body.data.token, text);
        const runs = Array.from({ length: body.data.count }, () => ({
          id: state.start({
            argv: body.data.args,
            env: body.data.env ?? {},
            token: body.data.token,
          }).handle,
        }));
        return Response.json({ runs }, { status: 201 });
      },
      "GET /v1/pools/:pool/runs": (request, state) => {
        if (!authorized(request)) return refused();
        const ids = (new URL(request.url).searchParams.get("ids") ?? "")
          .split(",")
          .filter(Boolean);
        const runs = ids.flatMap((id) => {
          const unit = state.unit(id);
          return unit ? [{ id, state: STATES[unit.state] }] : [];
        });
        return Response.json({ runs });
      },
      "POST /v1/pools/:pool/runs/stop": async (request, state) => {
        if (!authorized(request)) return refused();
        for (const id of StopBody.parse(await request.json()).ids)
          state.stop(id);
        return new Response(null, { status: 204 });
      },
    },
    {
      // The kit's "no room" answer, in this platform's shape.
      faults: {
        "capacity-200": () =>
          Response.json({ runs: [], failures: [{ reason: "capacity" }] }),
      },
    },
  );
}
