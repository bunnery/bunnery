/**
 * The invitation page (`/accept-invitation/:id`), the address an
 * organisation's invitation e-mail links to: signed out, it offers to sign
 * in or create an account and come back; signed in, it reads the invitation
 * (`/organization/get-invitation`) and accepts or declines it. One that
 * cannot be read (expired, answered, or for another address) says so.
 */
import { useState } from "react";
import { Button } from "../../kit/components/Button";
import { revealOnLeave } from "../../kit/components/reveal";
import { useText } from "../../kit/i18n/context";
import { useLocation, useParams } from "../../kit/routing";
import { useAuth } from "../context";
import { codeOf, UNVERIFIED_FOR_INVITATIONS } from "../errors";
import { useLeave } from "../flow";
import { FormAlert } from "../form";
import { Page } from "../frame/Page";
import { NotFound } from "../pages/NotFound";
import { Link } from "../router";
import { useRequest } from "../request";
import { useSession } from "../session";
import { invitationText } from "../text/account";
import { useCall } from "../useCall";

/** The invitation as `get-invitation` answers it. */
interface ReadInvitation {
  /** The organisation's name. */
  organizationName: string;
  /** Who sent it. */
  inviterEmail: string;
  /** The role offered. */
  role: string;
}

/** The invitation page; see the module comment. */
export function Invitation() {
  const { config } = useAuth();
  if (!config.description.organization.enabled) return <NotFound />;
  return <InvitationPage />;
}

/** The page, with the plugin on. */
function InvitationPage() {
  const { config } = useAuth();
  const t = useText(invitationText);
  const session = useSession();
  const location = useLocation();
  const here = `${config.basePath}${location.path ?? "/"}`;

  if (session.state.status === "idle" || session.state.status === "running") {
    return <Loading />;
  }
  const signedIn =
    session.state.status === "done" && session.state.data !== null;
  if (!signedIn) {
    const query = new URLSearchParams({
      [config.returnParam]: here,
    }).toString();
    return (
      <Page
        title={t("loadingTitle")}
        intro={t("signInFirst")}
        below={
          config.description.signUp.enabled && config.pages.signUp ? (
            <p>
              <Link to={`/sign-up?${query}`}>{t("signUp")}</Link>
            </p>
          ) : undefined
        }
      >
        <Link
          to={`/sign-in?${query}`}
          className="btn btn-primary auth-submit"
        >
          {t("signIn")}
        </Link>
      </Page>
    );
  }
  return <Answer />;
}

/** The skeleton while the session or the invitation is read. */
function Loading() {
  const t = useText(invitationText);
  return (
    <Page title={t("loadingTitle")}>
      <span
        ref={revealOnLeave}
        className="auth-skeleton auth-skeleton-button"
        role="status"
      >
        <span className="visually-hidden">{t("loading")}</span>
      </span>
    </Page>
  );
}

/** The invitation read, and the two answers. */
function Answer() {
  const { config, api } = useAuth();
  const leave = useLeave();
  const t = useText(invitationText);
  const { id = "" } = useParams<{ id: string }>();
  const [answered, setAnswered] = useState<"accepted" | "declined" | null>(
    null,
  );
  const invitation = useCall(
    async (signal) => {
      const result = await api.get("/organization/get-invitation", {
        query: { id },
        signal,
      });
      if (!result.ok) {
        return codeOf(result.error) === UNVERIFIED_FOR_INVITATIONS
          ? "unverified"
          : null;
      }
      return result.data as unknown as ReadInvitation;
    },
    { immediate: [] },
  );
  const accept = useRequest((signal) =>
    api.post("/organization/accept-invitation", {
      body: { invitationId: id },
      signal,
    }),
  );
  const decline = useRequest((signal) =>
    api.post("/organization/reject-invitation", {
      body: { invitationId: id },
      signal,
    }),
  );

  if (
    invitation.state.status === "idle" ||
    invitation.state.status === "running"
  ) {
    return <Loading />;
  }
  const read =
    invitation.state.status === "done" ? invitation.state.data : null;
  if (read === "unverified") {
    return (
      <Page
        title={t("unverifiedTitle")}
        intro={t("unverifiedBody")}
      >
        <Link
          to="/account/organizations"
          className="btn btn-primary auth-submit"
        >
          {t("continue")}
        </Link>
      </Page>
    );
  }
  if (read === null) {
    return (
      <Page
        title={t("goneTitle")}
        intro={t("goneBody")}
      >
        <Link
          to="/account/organizations"
          className="btn btn-primary auth-submit"
        >
          {t("continue")}
        </Link>
      </Page>
    );
  }
  const organization = read.organizationName;
  if (answered !== null) {
    return (
      <Page
        title={
          answered === "accepted"
            ? t("acceptedTitle", { organization })
            : t("declinedTitle")
        }
        intro={
          answered === "declined"
            ? t("declinedBody", { organization })
            : undefined
        }
      >
        <Button
          variant="primary"
          className="auth-submit"
          onClick={() => leave(config.afterSignIn, "signed-in")}
        >
          {t("continue")}
        </Button>
      </Page>
    );
  }
  const busy = accept.busy || decline.busy;
  return (
    <Page
      title={t("title", { organization })}
      intro={t("intro", { inviter: read.inviterEmail, role: read.role })}
    >
      <FormAlert problem={accept.problem ?? decline.problem} />
      <div className="auth-actions">
        <Button
          variant="primary"
          className="auth-submit"
          disabled={busy}
          aria-busy={accept.busy || undefined}
          onClick={async () => {
            const answer = await accept.send();
            if (answer !== undefined) setAnswered("accepted");
          }}
        >
          {t("accept", { organization })}
        </Button>
        <Button
          className="auth-submit"
          disabled={busy}
          aria-busy={decline.busy || undefined}
          onClick={async () => {
            const answer = await decline.send();
            if (answer !== undefined) setAnswered("declined");
          }}
        >
          {t("decline")}
        </Button>
      </div>
    </Page>
  );
}
