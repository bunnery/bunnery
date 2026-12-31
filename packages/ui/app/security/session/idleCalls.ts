/**
 * The security UI's binding of the kit's idle tracker (idle-timeout plan §9,
 * §11): the four calls over @bunnery/security's `GET /session`,
 * `POST /session/activity`, `POST /session/unlock` and `POST /session/end`,
 * each answer sorted into the kit's {@link IdleAnswer}.
 *
 * - `401 session_expired` and `session_locked` are refusals; `422
 *   unlock_failed` is a wrong unlock, with the tries left.
 * - An API without the routes (`404`, an older @bunnery/security) or a caller
 *   who is not signed in at all (any other `401`) is a session with no idle
 *   timeout: the guard shows the app, which says "Sign in required" or
 *   redirects as it always has.
 * - Anything else (a network failure, a `5xx`) is thrown, which the tracker
 *   reads as "could not reach the server" and retries.
 *
 * It also keeps the timeout's length from the last answer that had one
 * (`idle.timeoutMs`), for the signed-out sentence and `idleText`'s
 * `{duration}` (`timeoutMs`).
 */
import type {
  IdleAnswer,
  IdleCallOptions,
  IdleSessionCalls,
} from "../../kit/idle/types";
import type { SecurityClient } from "../api/client";
import type { Routes } from "../api/routes.gen";
import { dataOf } from "../api/client";
import { isApiError } from "../api/errors";

/** `GET /session`'s answer. */
type SessionDto = Routes["GET /session"]["responses"][200];

/** The binding: the kit's four calls, and what the answers showed of the timeout. */
export interface SecurityIdleCalls extends IdleSessionCalls {
  /** The timeout's length as the last answer with one said (`idle.timeoutMs`), ms; `null` before one. */
  timeoutMs: () => number | null;
}

/** A session answer in the kit's shape. */
function sessionAnswer(dto: SessionDto): IdleAnswer {
  return { kind: "session", operatorId: dto.operatorId, idle: dto.idle };
}

/** The answer a failed call stands for, or the error rethrown. */
function readFailureAnswer(error: unknown): IdleAnswer {
  if (!isApiError(error)) throw error;
  if (error.status === 401 && error.code === "session_expired")
    return { kind: "refused", reason: "expired" };
  if (error.status === 401 && error.code === "session_locked")
    return { kind: "refused", reason: "locked" };
  if (error.status === 422 && error.code === "unlock_failed") {
    const left = error.context.attemptsLeft;
    return {
      kind: "failed",
      attemptsLeft: typeof left === "number" ? left : 0,
    };
  }
  // No idle routes (an older API), or nobody signed in: no idle timeout here.
  if (error.status === 404 || error.status === 401)
    return { kind: "session", operatorId: "", idle: null };
  throw error;
}

/** The binding over `api`. */
export function securityIdleCalls(api: SecurityClient): SecurityIdleCalls {
  const { client } = api;
  let timeoutMs: number | null = null;
  /** Runs `call`, sorting its answer or its failure, and keeps the timeout's length. */
  const answer = async (
    call: () => Promise<SessionDto>,
  ): Promise<IdleAnswer> => {
    let dto: SessionDto;
    try {
      dto = await call();
    } catch (error) {
      return readFailureAnswer(error);
    }
    if (dto.idle !== null) timeoutMs = dto.idle.timeoutMs;
    return sessionAnswer(dto);
  };
  return {
    timeoutMs: () => timeoutMs,
    state: ({ signal }: IdleCallOptions) =>
      answer(() => dataOf(client.get("/session", { signal }))),
    activity: (kinds, { signal }) =>
      answer(() =>
        dataOf(
          client.post("/session/activity", {
            body: { kinds: [...kinds] },
            signal,
          }),
        ),
      ),
    unlock: (input, { signal }) =>
      answer(() =>
        dataOf(
          client.post("/session/unlock", {
            body: {
              ...(input.password === undefined
                ? {}
                : { password: input.password }),
              ...(input.code === undefined ? {} : { code: input.code }),
            },
            signal,
          }),
        ),
      ),
    end: async ({ signal }) => {
      try {
        await dataOf(client.post("/session/end", { signal }));
      } catch (error) {
        // Already signed out (a break-glass token refused, a host session
        // gone), or an API without the route: there is nothing left to end.
        if (isApiError(error) && (error.status === 401 || error.status === 404))
          return;
        throw error;
      }
    },
  };
}
