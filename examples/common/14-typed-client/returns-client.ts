/**
 * A typed client over `returns()` handlers: the route map is read from what
 * the handlers return, and a call's result is typed from it — its statuses,
 * its bodies, its declared headers, and the media type a call asks for.
 *
 * ```bash
 * bun 14-typed-client/returns-client.ts
 * ```
 *
 * - **A handler's return type is its route's `200`**, and each
 *   `reply(status, body)` it can return adds that status: `r.status === 404`
 *   narrows `r.error` to the 404's body.
 * - **`r.headers`** is the response's headers by lower-case name, the ones
 *   the status declares typed (`r.headers.location` is a `string` on a 201
 *   that declares it).
 * - **`accept`** sends `Accept` and, on a status with several media types,
 *   types the body as the one asked for.
 * - **A tagged union** narrows on its tag.
 * - Each `@ts-expect-error` is a line the compiler refuses;
 *   `bun scripts/typecheck.ts` fails if one starts to compile.
 */
import type { RoutesOf } from "@bunnery/common";
import {
  BunRouter,
  defineRoutes,
  noopLogger,
  reply,
  returns,
} from "@bunnery/common";
import { createClient } from "@bunnery/client";
import { z } from "zod";
import { check, checkEqual, summary } from "../shared/check";
import { show, step, title } from "../shared/console";

title("A typed client over returns() handlers");

const User = z.object({ id: z.string(), name: z.string() });
const Report = z.object({ id: z.string(), total: z.number() });
const UserView = z.object({ kind: z.literal("user"), id: z.string() });
const TeamView = z.object({ kind: z.literal("team"), name: z.string() });
/** The users the routes answer from. */
const users = new Map([["1", { id: "1", name: "Ada" }]]);

const api = defineRoutes("/api", (r) => ({
  // No table: the return type is the map.
  getUser: r.get(
    "/users/:id",
    returns(
      (req) =>
        users.get(req.params.id) ?? reply(404, { title: "no such user" }),
    ),
  ),
  create: r.post(
    "/users",
    returns(
      {
        201: {
          headers: z.object({ location: z.string() }),
          content: { "application/json": User },
        },
      },
      () =>
        reply(
          201,
          { id: "2", name: "Grace" },
          {
            headers: { location: "/api/users/2" },
          },
        ),
    ),
  ),
  report: r.get(
    "/report",
    returns(
      {
        200: {
          content: { "application/json": Report, "text/csv": z.string() },
        },
      },
      (req) =>
        req.accepts(["json", "csv"]) === "csv"
          ? reply(200, "id,total\nr1,3", { type: "text/csv" })
          : { id: "r1", total: 3 },
    ),
  ),
  who: r.get(
    "/who/:kind",
    returns(
      { 200: z.discriminatedUnion("kind", [UserView, TeamView]) },
      (req) =>
        req.params.kind === "team"
          ? { kind: "team" as const, name: "core" }
          : { kind: "user" as const, id: "7" },
    ),
  ),
}));

const app = new BunRouter({ logger: noopLogger });
app.use(api.mount, api.router);
const client = createClient<RoutesOf<typeof api>>({
  baseUrl: "http://app.test",
  fetch: (request) => app.fetch(request),
});

/* ------------------------------------------------------------------ */
step("Statuses from the handler's return type");

const found = await client.get("/api/users/:id", { params: { id: "1" } });
if (found.ok) {
  const name: string = found.data.name;
  checkEqual("the 200 is the handler's value", name, "Ada");
}
const missing = await client.get("/api/users/:id", { params: { id: "9" } });
if (!missing.ok && missing.status === 404) {
  const problem: string = missing.error.title;
  checkEqual(
    "reply(404, …) is the 404, narrowed by status",
    problem,
    "no such user",
  );
}
check("both answered", found.ok && !missing.ok, [found.status, missing.status]);

/* ------------------------------------------------------------------ */
step("A result's headers");

const made = await client.post("/api/users");
if (made.ok) {
  const location: string = made.headers.location;
  checkEqual("the declared location, typed", location, "/api/users/2");
  show("content-type, any other header", made.headers["content-type"]);
} else {
  check("the 201 arrived", false, made);
}

/* ------------------------------------------------------------------ */
step("accept: one media type, one body type");

const csv = await client.get("/api/report", { accept: "text/csv" });
if (csv.ok) {
  const text: string = csv.data;
  checkEqual("text/csv's body is a string", text, "id,total\nr1,3");
}
const json = await client.get("/api/report", { accept: "application/json" });
if (json.ok) {
  const total: number = json.data.total;
  checkEqual("application/json's is the Report", total, 3);
}

/* ------------------------------------------------------------------ */
step("A tagged union narrows on its tag");

const team = await client.get("/api/who/:kind", { params: { kind: "team" } });
if (team.ok && team.data.kind === "team") {
  checkEqual("the team member's name", team.data.name, "core");
} else {
  check("the team member arrived", false, team);
}

/** Never called: each line is a compile error, which is the check. */
export const refusedAtCompileTime = async () => {
  // @ts-expect-error -- text/html is not a media type the route declares
  await client.get("/api/report", { accept: "text/html" });
  const who = await client.get("/api/who/:kind", { params: { kind: "user" } });
  // @ts-expect-error -- a "user" member has no name
  if (who.ok && who.data.kind === "user") void who.data.name;
};
check("the refused calls stay compile errors (bun scripts/typecheck.ts)", true);

summary();
