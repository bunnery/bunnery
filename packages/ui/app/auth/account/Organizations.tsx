/**
 * The organisations page (`/account/organizations`, with the
 * `organization` plugin): the invitations waiting for an answer first
 * (`/organization/list-user-invitations`, accepted or declined here), then
 * the organisations the person belongs to (`/organization/list`), the active
 * one marked and any other made active with `/organization/set-active`.
 * Creating and leaving an organisation, and managing members, are not here.
 */
import type { AccountSession } from "./AccountFrame";
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { EmptyState } from "../../kit/components/EmptyState";
import { useText } from "../../kit/i18n/context";
import { useAuth } from "../context";
import { codeOf, UNVERIFIED_FOR_INVITATIONS } from "../errors";
import { FormAlert } from "../form";
import { useRequest } from "../request";
import { accountText, organizationsText } from "../text/account";
import { useCall } from "../useCall";
import { AccountFrame } from "./AccountFrame";
import { NotFound } from "../pages/NotFound";

/** One organisation as `/organization/list` answers it. */
interface ListedOrganization {
  /** Its id. */
  id: string;
  /** Its name. */
  name: string;
  /** Its slug. */
  slug: string;
}

/** One invitation as `/organization/list-user-invitations` answers it. */
interface ListedInvitation {
  /** Its id. */
  id: string;
  /** The organisation's name. */
  organizationName: string;
  /** The role offered. */
  role: string;
  /** `pending` until answered. */
  status: string;
}

/** The organisations page; see the module comment. */
export function Organizations() {
  const { config } = useAuth();
  const t = useText(organizationsText);
  if (!config.description.organization.enabled) return <NotFound />;
  return (
    <AccountFrame
      title={t("title")}
      intro={t("intro")}
    >
      {(_user, session, reload) => (
        <OrganizationList
          session={session}
          onActiveChange={reload}
        />
      )}
    </AccountFrame>
  );
}

/** Props of {@link OrganizationList}. */
interface OrganizationListProps {
  /** The session in use, which names the active organisation. */
  session: AccountSession;
  /** Called once the active organisation changed, to read the session again. */
  onActiveChange: () => void;
}

/** The invitations and organisations, once the frame knows who is signed in. */
function OrganizationList({ session, onActiveChange }: OrganizationListProps) {
  const { api } = useAuth();
  const t = useText(organizationsText);
  const a = useText(accountText);
  const [said, setSaid] = useState("");
  const lists = useCall(
    async (signal) => {
      const [organizations, invitations] = await Promise.all([
        api.get("/organization/list", { signal }),
        api.get("/organization/list-user-invitations", { signal }),
      ]);
      // better-auth lists invitations only to an account whose address is
      // confirmed: the organisations still show, with a line saying so.
      const unverified =
        !invitations.ok &&
        codeOf(invitations.error) === UNVERIFIED_FOR_INVITATIONS;
      if (!organizations.ok || (!invitations.ok && !unverified)) {
        throw new Error("the organisation lists could not be read");
      }
      return {
        organizations: (organizations.data ??
          []) as unknown as ListedOrganization[],
        invitations: unverified
          ? []
          : ((invitations.data ?? []) as unknown as ListedInvitation[]).filter(
              (invitation) => invitation.status === "pending",
            ),
        unverified,
      };
    },
    { immediate: [] },
  );
  const activate = useRequest((signal, organizationId: string) =>
    api.post("/organization/set-active", { body: { organizationId }, signal }),
  );
  const accept = useRequest((signal, invitationId: string) =>
    api.post("/organization/accept-invitation", {
      body: { invitationId },
      signal,
    }),
  );
  const decline = useRequest((signal, invitationId: string) =>
    api.post("/organization/reject-invitation", {
      body: { invitationId },
      signal,
    }),
  );
  const busy = activate.busy || accept.busy || decline.busy;

  if (lists.state.status === "failed") {
    return (
      <div className="auth-account-body">
        <p className="auth-intro">{t("failed")}</p>
        <Button
          variant="primary"
          onClick={() => void lists.run()}
        >
          {a("retry")}
        </Button>
      </div>
    );
  }
  if (lists.state.status !== "done") {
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
  const { organizations, invitations, unverified } = lists.state.data;

  return (
    <div className="auth-account-body">
      <FormAlert
        problem={activate.problem ?? accept.problem ?? decline.problem}
      />
      <p
        role="status"
        className="auth-hint"
      >
        {said}
      </p>
      {unverified && (
        <p className="auth-intro">{t("invitationsNeedVerifiedEmail")}</p>
      )}
      {invitations.length > 0 && (
        <section
          className="auth-account-section"
          aria-labelledby="auth-invitations"
        >
          <h2
            id="auth-invitations"
            className="auth-section-title"
          >
            {t("invitationsHeading")}
          </h2>
          <ul className="auth-sessions">
            {invitations.map((invitation) => {
              const organization = invitation.organizationName;
              return (
                <li
                  key={invitation.id}
                  className="auth-session"
                >
                  <p className="auth-session-main auth-session-device">
                    {t("invitation", { organization, role: invitation.role })}
                  </p>
                  <div className="auth-code-actions">
                    <Button
                      size="sm"
                      variant="primary"
                      disabled={busy}
                      aria-label={t("acceptNamed", { organization })}
                      onClick={async () => {
                        setSaid("");
                        const answer = await accept.send(invitation.id);
                        if (answer === undefined) return;
                        setSaid(t("accepted", { organization }));
                        void lists.run();
                      }}
                    >
                      {t("accept")}
                    </Button>
                    <Button
                      size="sm"
                      disabled={busy}
                      aria-label={t("declineNamed", { organization })}
                      onClick={async () => {
                        setSaid("");
                        const answer = await decline.send(invitation.id);
                        if (answer === undefined) return;
                        setSaid(t("declined", { organization }));
                        void lists.run();
                      }}
                    >
                      {t("decline")}
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {organizations.length === 0 ? (
        <EmptyState
          title={t("none")}
          description={t("noneBody")}
        />
      ) : (
        <ul className="auth-sessions">
          {organizations.map((organization) => {
            const active = organization.id === session.activeOrganizationId;
            return (
              <li
                key={organization.id}
                className="auth-session"
              >
                <p className="auth-session-main auth-session-device">
                  {organization.name}
                  {active && <span className="auth-badge">{t("active")}</span>}
                </p>
                {!active && (
                  <Button
                    size="sm"
                    disabled={busy}
                    onClick={async () => {
                      setSaid("");
                      const answer = await activate.send(organization.id);
                      if (answer === undefined) return;
                      setSaid(t("switched", { name: organization.name }));
                      onActiveChange();
                    }}
                  >
                    {t("switchTo", { name: organization.name })}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
