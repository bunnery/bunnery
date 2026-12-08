/**
 * Compile-time checks of `./client`, read by `bun run check` (never by
 * `bun test`): `createAuthClient` over the generated map types each route's
 * body and answer, passes @bunnery/client's flags through, and refuses a map that
 * is not better-auth's or options without a `baseUrl`. Each
 * `@ts-expect-error` is a negative control: it fails the check if the error
 * it expects goes away.
 */
import type { Client, RouteEntry } from "@bunnery/client";
import type { AuthClientOptions, AuthRoutes } from "../../lib/client";
import { createAuthClient } from "../../lib/client";
import type { Routes, User } from "./routes.gen";
import { manifest } from "./routes.gen";

type Equal<X, Y> =
  (<T>() => T extends X ? 1 : 2) extends <T>() => T extends Y ? 1 : 2
    ? true
    : false;

type IsAny<T> = 0 extends 1 & T ? true : false;

const client = createAuthClient<Routes>({ baseUrl: "/api/auth", manifest });

// The client is @bunnery/client's, over the map: not `any`.
export const _client: Equal<typeof client, Client<Routes>> = true;
export const _notAny: IsAny<typeof client> = false;

// The generated map is an AuthRoutes.
export const _routes: Routes extends AuthRoutes<Routes> ? true : false = true;

/** The success data of a call's result. */
type DataOf<P> =
  Extract<Awaited<P>, { ok: true }> extends { data: infer D } ? D : never;

// The session route's answer is the map's: a session and its user, or null.
type SessionData = DataOf<ReturnType<typeof client.get<"/get-session">>>;
export const _session: Equal<NonNullable<SessionData>["user"], User> = true;
export const _nullable: null extends SessionData ? true : false = true;

export async function calls(): Promise<void> {
  // A body typed by the map.
  await client.post("/sign-in/email", {
    body: { email: "a@example.test", password: "secret" },
  });
  // @ts-expect-error `password` is required by the map.
  await client.post("/sign-in/email", { body: { email: "a@example.test" } });
  // @ts-expect-error a route the map does not have.
  await client.get("/not-a-route");
  // The manifest's operation names.
  await client.op.signInEmail({
    body: { email: "a@example.test", password: "secret" },
  });

  // @bunnery/client's flags pass through: with throwOnError the data comes back.
  const throwing = createAuthClient<Routes, { throwOnError: true }>({
    baseUrl: "/api/auth",
    throwOnError: true,
  });
  const user: User = (
    await throwing.post("/sign-in/email", {
      body: { email: "a@example.test", password: "secret" },
    })
  ).user;
  void user;
}

// @ts-expect-error the flags ask for throwOnError, so the options must set it.
createAuthClient<Routes, { throwOnError: true }>({ baseUrl: "/api/auth" });

// @ts-expect-error baseUrl is required.
createAuthClient<Routes>({ manifest });

// Every other createClient option is accepted.
export const _options: AuthClientOptions<Routes> = {
  baseUrl: "https://auth.example.com/api/auth",
  credentials: "same-origin",
  fetch: (request) => fetch(request),
  headers: { "x-app": "1" },
  retry: false,
  timeout: 5_000,
  manifest,
};

/** A map from another API: no better-auth session route. */
interface OtherRoutes {
  /** Some other API's route. */
  "GET /users": RouteEntry & { responses: { 200: string[] } };
}

// @ts-expect-error a map without better-auth's session route is not an AuthRoutes.
createAuthClient<OtherRoutes>({ baseUrl: "/api" });
