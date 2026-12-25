/**
 * The sign-in side's single pages, each the full UI's page in the host's
 * layout over an `AuthUiProvider` (`./core.tsx`). Each imports its own page
 * only, so a host importing `SignInForm` alone bundles none of the others.
 */
import type { AuthPageProps } from "../../../lib/auth/embed.ts";
import { ForgotPassword } from "../pages/ForgotPassword";
import { MagicLink } from "../pages/MagicLink";
import { ResetPassword } from "../pages/ResetPassword";
import { SignIn } from "../pages/SignIn";
import { SignUp } from "../pages/SignUp";
import { TwoFactor } from "../pages/TwoFactor";
import { VerifyEmail as VerifyEmailPage } from "../pages/VerifyEmail";
import { SinglePage } from "./core";

/** See `lib/auth/embed.ts`. */
export function SignInForm(props: AuthPageProps) {
  return (
    <SinglePage
      name="SignInForm"
      path="/sign-in"
      {...props}
    >
      <SignIn />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function SignUpForm(props: AuthPageProps) {
  return (
    <SinglePage
      name="SignUpForm"
      path="/sign-up"
      {...props}
    >
      <SignUp />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function ForgotPasswordForm(props: AuthPageProps) {
  return (
    <SinglePage
      name="ForgotPasswordForm"
      path="/forgot-password"
      {...props}
    >
      <ForgotPassword />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function ResetPasswordForm(props: AuthPageProps) {
  return (
    <SinglePage
      name="ResetPasswordForm"
      path="/reset-password"
      {...props}
    >
      <ResetPassword />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function VerifyEmail(props: AuthPageProps) {
  return (
    <SinglePage
      name="VerifyEmail"
      path="/verify-email"
      {...props}
    >
      <VerifyEmailPage />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function TwoFactorForm(props: AuthPageProps) {
  return (
    <SinglePage
      name="TwoFactorForm"
      path="/two-factor"
      {...props}
    >
      <TwoFactor />
    </SinglePage>
  );
}

/** See `lib/auth/embed.ts`. */
export function MagicLinkForm(props: AuthPageProps) {
  return (
    <SinglePage
      name="MagicLinkForm"
      path="/sign-in/link"
      {...props}
    >
      <MagicLink />
    </SinglePage>
  );
}
