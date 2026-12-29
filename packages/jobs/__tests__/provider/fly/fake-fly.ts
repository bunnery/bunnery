import type {
  FakePlatform,
  FakePlatformState,
} from "../../../lib/provider/testing/index";
import { fakePlatform } from "../../../lib/provider/testing/index";

/**
 * A fake of Fly's Machines REST API, for `flyMachines`: the app, the list
 * and one Machine, create, start, stop and the lease, each failure rendered
 * as `{ "error": … }` with its status. A pool Machine started becomes a fake
 * unit; a created Machine is one, named by its handle. It follows Fly's
 * documentation, not a live call: the answer for a held lease (409), a spent
 * quota (402) and a full region (412, "insufficient resources") are not
 * documented, and are this fake's reading.
 */

/** The token the fake accepts. A test value, not a token. */
export const FAKE_FLY_TOKEN = "fake-fly-token-not-a-real-token";

/** The app it knows. */
export const FAKE_APP = "jobs-workers";

/** The pool's Machine ids, each created stopped. */
export function poolIds(size: number): string[] {
  return Array.from(
    { length: size },
    (_, index) => `e784${String(index + 1).padStart(10, "0")}`,
  );
}

/** One Machine the fake holds. */
export interface FakeMachine {
  /** Its id. */
  readonly id: string;
  /** Its state, unless its unit has exited since. */
  state: string;
  /** The fake unit it runs, once started. */
  unit?: string;
  /** Whether it destroys itself when its unit exits. */
  autoDestroy: boolean;
  /** Its services: a worker needs none. */
  services: unknown[];
  /** Its lease's nonce and expiry, epoch ms. */
  lease?: { nonce: string; expiresAt: number };
  /** The config it was created with, for a created Machine. */
  config?: Record<string, unknown>;
  /** The region it was created in. */
  region?: string;
}

/** What the fake saw, and how a test steers it. */
export interface FakeFly {
  /** The fake, for the kit. */
  platform: FakePlatform;
  /** The Machines, by id. */
  machines: Map<string, FakeMachine>;
  /** Every start, by Machine id, in order. */
  starts: string[];
  /** Every lease taken, by Machine id, in order. */
  leases: string[];
  /** Every call, as `METHOD /path`, in order. */
  calls: string[];
}

/** A Fly error answer. */
function flyError(
  status: number,
  error: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json({ error }, { status, headers });
}

/** A route's path parameters. */
function params(request: Request): Record<string, string> {
  return (
    (request as Request & { params?: Record<string, string> }).params ?? {}
  );
}

/** Starts the fake on a free port, with a pool of `pool` stopped Machines. Close it after the test. */
export async function flyFake(
  options: {
    /** How many pool Machines exist, stopped. Defaults to 4. */
    pool?: number;
    /** Whether the token must be {@link FAKE_FLY_TOKEN} (default), or only a bearer token. */
    verify?: "token" | "shape";
  } = {},
): Promise<FakeFly> {
  const verify = options.verify ?? "token";
  const fake: Omit<FakeFly, "platform"> = {
    machines: new Map(
      poolIds(options.pool ?? 4).map((id) => [
        id,
        { id, state: "stopped", autoDestroy: false, services: [] },
      ]),
    ),
    starts: [],
    leases: [],
    calls: [],
  };

  /** A Machine's state now: a started one whose unit exited has stopped, or destroyed itself. */
  const current = (
    machine: FakeMachine,
    state: FakePlatformState,
  ): FakeMachine => {
    if (
      machine.unit !== undefined &&
      machine.state === "started" &&
      state.unit(machine.unit)?.state === "exited"
    ) {
      machine.state = machine.autoDestroy ? "destroyed" : "stopped";
    }
    return machine;
  };

  /** A Machine as the API renders it. */
  const render = (machine: FakeMachine) => ({
    id: machine.id,
    state: machine.state,
    ...(machine.region === undefined ? {} : { region: machine.region }),
    config: { ...machine.config, services: machine.services },
  });

  /** The checks every route makes first: the token, and the app. */
  const refused = (request: Request): Response | undefined => {
    fake.calls.push(`${request.method} ${new URL(request.url).pathname}`);
    const authorization = request.headers.get("authorization") ?? "";
    if (
      verify === "token"
        ? authorization !== `Bearer ${FAKE_FLY_TOKEN}`
        : !/^Bearer \S+$/.test(authorization)
    ) {
      return flyError(401, "unauthorized");
    }
    return params(request).app === FAKE_APP
      ? undefined
      : flyError(404, "app not found");
  };

  /** The Machine a route names, or its refusal. */
  const machineOf = (
    request: Request,
    state: FakePlatformState,
  ): FakeMachine | Response => {
    const refusal = refused(request);
    if (refusal !== undefined) return refusal;
    const machine = fake.machines.get(params(request).id ?? "");
    return machine === undefined
      ? flyError(404, "machine not found")
      : current(machine, state);
  };

  /** Whether a call on a leased Machine carries the lease's nonce. */
  const leaseAllows = (request: Request, machine: FakeMachine): boolean =>
    machine.lease === undefined ||
    machine.lease.expiresAt <= Date.now() ||
    request.headers.get("fly-machine-lease-nonce") === machine.lease.nonce;

  const platform = await fakePlatform(
    {
      "GET /v1/apps/:app": (request) =>
        refused(request) ?? Response.json({ name: FAKE_APP }),

      "GET /v1/apps/:app/machines": (request, state) =>
        refused(request) ??
        Response.json(
          [...fake.machines.values()].map((machine) =>
            render(current(machine, state)),
          ),
        ),

      "GET /v1/apps/:app/machines/:id": (request, state) => {
        const machine = machineOf(request, state);
        return machine instanceof Response
          ? machine
          : Response.json(render(machine));
      },

      "POST /v1/apps/:app/machines": async (request, state) => {
        const refusal = refused(request);
        if (refusal !== undefined) return refusal;
        const body = (await request.json()) as {
          config?: {
            image?: unknown;
            init?: { cmd?: unknown };
            env?: Record<string, string>;
            auto_destroy?: unknown;
          };
          region?: string;
        };
        const cmd = body.config?.init?.cmd;
        if (
          typeof body.config?.image !== "string" ||
          !Array.isArray(cmd) ||
          !cmd.every((one) => typeof one === "string")
        ) {
          return flyError(422, "invalid machine config");
        }
        // The unit's arguments are the summon's: those after the worker's
        // command.
        const first = (cmd as string[]).findIndex((one) =>
          one.startsWith("--bun-jobs-summon-"),
        );
        const unit = state.start({
          argv: first === -1 ? [] : (cmd as string[]).slice(first),
          env: { ...body.config.env },
        });
        const machine: FakeMachine = {
          id: unit.handle,
          state: "started",
          unit: unit.handle,
          autoDestroy: body.config.auto_destroy === true,
          services: [],
          config: body.config as Record<string, unknown>,
          ...(body.region === undefined ? {} : { region: body.region }),
        };
        fake.machines.set(machine.id, machine);
        return Response.json({ ...render(machine), state: "created" });
      },

      "POST /v1/apps/:app/machines/:id/lease": async (request, state) => {
        const machine = machineOf(request, state);
        if (machine instanceof Response) return machine;
        const body = (await request.json()) as { ttl?: unknown };
        if (
          machine.lease !== undefined &&
          machine.lease.expiresAt > Date.now()
        ) {
          return flyError(409, "lease currently held");
        }
        const ttl = typeof body.ttl === "number" ? body.ttl : 30;
        machine.lease = {
          nonce: crypto.randomUUID(),
          expiresAt: Date.now() + ttl * 1_000,
        };
        fake.leases.push(machine.id);
        return Response.json(
          {
            status: "success",
            data: {
              nonce: machine.lease.nonce,
              expires_at: Math.floor(machine.lease.expiresAt / 1_000),
              owner: "fake",
              description: "",
              version: "1",
            },
          },
          { status: 201 },
        );
      },

      "DELETE /v1/apps/:app/machines/:id/lease": (request, state) => {
        const machine = machineOf(request, state);
        if (machine instanceof Response) return machine;
        if (
          machine.lease === undefined ||
          request.headers.get("fly-machine-lease-nonce") !== machine.lease.nonce
        ) {
          return flyError(409, "lease not held by this nonce");
        }
        machine.lease = undefined;
        return Response.json({ status: "success" });
      },

      "POST /v1/apps/:app/machines/:id/start": (request, state) => {
        const machine = machineOf(request, state);
        if (machine instanceof Response) return machine;
        if (!leaseAllows(request, machine)) {
          return flyError(412, "lease nonce mismatch");
        }
        const previous = machine.state;
        if (previous === "stopped" || previous === "suspended") {
          // A pool Machine gets no summon arguments: its command was fixed
          // when it was created.
          machine.unit = state.start({ argv: [] }).handle;
          machine.state = "started";
          fake.starts.push(machine.id);
        }
        return Response.json({ previous_state: previous });
      },

      "POST /v1/apps/:app/machines/:id/stop": (request, state) => {
        const machine = machineOf(request, state);
        if (machine instanceof Response) return machine;
        if (machine.unit !== undefined) state.stop(machine.unit);
        machine.state = machine.autoDestroy ? "destroyed" : "stopped";
        return Response.json({ ok: true });
      },
    },
    {
      faults: {
        transient: () => flyError(500, "internal error"),
        throttled: (_request, { retryAfterMs }) =>
          flyError(429, "rate limit exceeded", {
            "retry-after": String(Math.ceil(retryAfterMs / 1000)),
          }),
        quota: () => flyError(402, "organization machine quota reached"),
        auth: () => flyError(401, "unauthorized"),
        misconfigured: () => flyError(404, "app not found"),
        conflict: () => flyError(409, "conflict"),
        // A pool with nothing to start answers its listing whole; a create
        // in a full region is refused.
        "capacity-200": (request) =>
          request.method === "GET"
            ? Response.json([])
            : flyError(412, "insufficient resources to create machine"),
      },
    },
  );
  return Object.assign(fake, { platform });
}
