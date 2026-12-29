/**
 * The account side's single pages, each the full UI's page in the host's
 * layout over an `AuthUiProvider` (`./core.tsx`), loaded on demand as on
 * the full UI.
 */
import type {
  AcceptInvitationProps,
  AuthPageProps,
} from "../../../lib/auth/embed.ts";
import { useMemo } from "react";
import {
  Confirm,
  Invitation,
  Organizations as OrganizationsPage,
  Profile,
  Security,
  Sessions,
  TwoFactorSetup as TwoFactorSetupPage,
} from "../lazy";
import { SinglePage } from "./core";

/** See `lib/auth/embed.ts`. */
export function TwoFactorSetup(props: AuthPageProps) {
  return (
    <SinglePage
      name="TwoFactorSetup"
      path="/account/two-factor"
      {...props}
    >
      <TwoFactorSetupPage />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function AccountProfile(props: AuthPageProps) {
  return (
    <SinglePage
      name="AccountProfile"
      path="/account"
      {...props}
    >
      <Profile />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function AccountSecurity(props: AuthPageProps) {
  return (
    <SinglePage
      name="AccountSecurity"
      path="/account/security"
      {...props}
    >
      <Security />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function AccountSessions(props: AuthPageProps) {
  return (
    <SinglePage
      name="AccountSessions"
      path="/account/sessions"
      {...props}
    >
      <Sessions />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function Organizations(props: AuthPageProps) {
  return (
    <SinglePage
      name="Organizations"
      path="/account/organizations"
      {...props}
    >
      <OrganizationsPage />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function AcceptInvitation({
  invitationId,
  ...props
}: AcceptInvitationProps) {
  if (typeof invitationId !== "string" || invitationId === "") {
    throw new TypeError(
      "AcceptInvitation: invitationId must be a non-empty string",
    );
  }
  const params = useMemo(() => ({ id: invitationId }), [invitationId]);
  return (
    <SinglePage
      name="AcceptInvitation"
      path={`/accept-invitation/${encodeURIComponent(invitationId)}`}
      params={params}
      {...props}
    >
      <Invitation />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function ConfirmIdentity(props: AuthPageProps) {
  return (
    <SinglePage
      name="ConfirmIdentity"
      path="/confirm"
      {...props}
    >
      <Confirm />
    </SinglePage>
  );
}
