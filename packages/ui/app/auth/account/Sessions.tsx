/**
 * The sessions page (`/account/sessions`): every device signed in to the
 * account (`/list-sessions`, which better-auth answers whole, so it is paged
 * here), each with its device, the address it signed in from, when it
 * signed in and when it was last active; the browser in use marked "This
 * device" and listed first. Any other device can be signed out
 * (`/revoke-session`), or all of them at once (`/revoke-other-sessions`).
 * A phone shows each as a card (the stylesheet's). A session too old to
 * list them offers to confirm it's you, or to sign in again, and come back.
 */
import type { AccountSession } from "./AccountFrame";
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { EmptyState } from "../../kit/components/EmptyState";
import { Pager } from "../../kit/components/Pager";
import { useClientPage } from "../../kit/components/useClientPage";
import { useFormat, useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { FormAlert } from "../form";
import { useRequest } from "../request";
import { accountText, sessionsText } from "../text/account";
import { useCall } from "../useCall";
import { AccountFrame } from "./AccountFrame";
import { deviceOf } from "./device";
import { FreshLink } from "./FreshLink";
import { needsFresh } from "../confirm";
import { problemOf } from "../errors";
import type { AuthProblem } from "../errors";

/** A list that was answered with a failure: the answer, read. */
class ListFailed extends Error {
  /** The failed answer, read (`problemOf`). */
  readonly problem: AuthProblem;

  constructor(status: number, problem: AuthProblem) {
    super(`list-sessions answered ${status}`);
    this.problem = problem;
  }
}

/** The answer a failed list carried, or `null` for a dropped connection. */
function problemIn(error: Error): AuthProblem | null {
  return error instanceof ListFailed ? error.problem : null;
}

/** Sessions on one page of the list. */
const PAGE_SIZE = 10;

/** One session as `/list-sessions` answers it. */
interface ListedSession {
  /** Its id. */
  id: string;
  /** Its token, which `/revoke-session` names. */
  token: string;
  /** The `User-Agent` it signed in with. */
  userAgent?: string | null;
  /** The address it signed in from. */
  ipAddress?: string | null;
  /** When it signed in. */
  createdAt: string | Date;
  /** When it was last refreshed. */
  updatedAt: string | Date;
}

/** The sessions page; see the module comment. */
export function Sessions() {
  const t = useText(sessionsText);
  return (
    <AccountFrame
      title={t("title")}
      intro={t("intro")}
    >
      {(_user, session) => <SessionList current={session} />}
    </AccountFrame>
  );
}

/** Props of {@link SessionList}. */
interface SessionListProps {
  /** The session of the browser in use. */
  current: AccountSession;
}

/** The list, loaded once the frame knows who is signed in. */
function SessionList({ current }: SessionListProps) {
  const { api } = useAuth();
  const t = useText(sessionsText);
  const a = useText(accountText);
  const format = useFormat();
  const [said, setSaid] = useState("");
  const list = useCall(
    async (signal) => {
      const result = await api.get("/list-sessions", { signal });
      // A session older than better-auth's `freshAge` may not list them.
      if (!result.ok) {
        throw new ListFailed(
          result.status,
          problemOf({ status: result.status, error: result.error }),
        );
      }
      return result.data ?? [];
    },
    { immediate: [] },
  );
  const revoke = useRequest((signal, token: string) =>
    api.post("/revoke-session", { body: { token }, signal }),
  );
  const revokeOthers = useRequest((signal) =>
    api.post("/revoke-other-sessions", { body: {}, signal }),
  );

  const sessions = [...(list.state.data ?? [])].sort(
    (a, b) =>
      Number(b.token === current.token) - Number(a.token === current.token) ||
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );
  const page = useClientPage(sessions, PAGE_SIZE);

  if (list.state.status === "failed") {
    const problem = problemIn(list.state.error);
    if (needsFresh(problem?.code)) {
      return (
        <div className="auth-account-body">
          <p className="auth-intro">{t("stale")}</p>
          <FreshLink
            problem={problem}
            className="btn btn-primary auth-submit"
          />
        </div>
      );
    }
    return (
      <div className="auth-account-body">
        <p className="auth-intro">{t("failed")}</p>
        <Button
          variant="primary"
          onClick={() => void list.run()}
        >
          {a("retry")}
        </Button>
      </div>
    );
  }
  if (list.state.status !== "done") {
    return (
      <ul
        className="auth-sessions"
        aria-busy="true"
      >
        <li
          className="auth-session auth-skeleton auth-skeleton-session"
          role="status"
        >
          <span className="visually-hidden">{t("loading")}</span>
        </li>
      </ul>
    );
  }

  const nameOf = (session: ListedSession): string => {
    const { browser, system } = deviceOf(session.userAgent);
    if (browser === null) return t("unknownDevice");
    return system === null ? browser : t("device", { browser, system });
  };
  const others = sessions.filter((session) => session.token !== current.token);
  const busy = revoke.busy || revokeOthers.busy;

  return (
    <div className="auth-account-body">
      <FormAlert problem={revoke.problem ?? revokeOthers.problem} />
      <p
        role="status"
        className="auth-hint"
      >
        {said}
      </p>
      {others.length === 0 && (
        <EmptyState
          title={t("onlyThis")}
          description={t("onlyThisBody")}
        />
      )}
      <ul className="auth-sessions">
        {page.rows.map((session) => {
          const name = nameOf(session);
          const mine = session.token === current.token;
          return (
            <li
              key={session.id}
              className="auth-session"
            >
              <div className="auth-session-main">
                <p className="auth-session-device">
                  {name}
                  {mine && (
                    <span className="auth-badge">{t("thisDevice")}</span>
                  )}
                </p>
                <p className="auth-session-facts">
                  <span>
                    {session.ipAddress
                      ? t("place", { address: session.ipAddress })
                      : t("unknownPlace")}
                  </span>
                  <span>
                    {t("signedIn", {
                      date: format.date(new Date(session.createdAt)),
                    })}
                  </span>
                  <span>
                    {t("lastActive", {
                      date: format.date(new Date(session.updatedAt)),
                    })}
                  </span>
                </p>
              </div>
              {!mine && (
                <Button
                  size="sm"
                  disabled={busy}
                  aria-label={t("revokeNamed", { device: name })}
                  onClick={async () => {
                    setSaid("");
                    const answer = await revoke.send(session.token);
                    if (answer === undefined) return;
                    setSaid(t("revoked", { device: name }));
                    void list.run();
                  }}
                >
                  {t("revoke")}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {page.paged && page.total > page.limit && (
        <Pager
          offset={page.offset}
          limit={page.limit}
          total={page.total}
          itemCount={page.rows.length}
          onChange={page.onChange}
          label={t("pager")}
        />
      )}
      {others.length > 0 && (
        <Button
          className="auth-submit"
          disabled={busy}
          aria-busy={revokeOthers.busy || undefined}
          onClick={async () => {
            setSaid("");
            const answer = await revokeOthers.send();
            if (answer === undefined) return;
            setSaid(t("othersRevoked"));
            void list.run();
          }}
        >
          {t("revokeOthers")}
        </Button>
      )}
    </div>
  );
}
