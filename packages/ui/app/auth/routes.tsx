/** The pages, by path under the base path. */
import type { RouteDef } from "../kit/routing";
import { Navigate } from "./router";
import { CheckEmail } from "./pages/CheckEmail";
import { ForgotPassword } from "./pages/ForgotPassword";
import { Problem } from "./pages/Problem";
import { ResetPassword } from "./pages/ResetPassword";
import { SignIn } from "./pages/SignIn";
import { SignOut } from "./pages/SignOut";
import { SignUp } from "./pages/SignUp";
import { VerifyEmail } from "./pages/VerifyEmail";
import { TwoFactor } from "./pages/TwoFactor";
import { MagicLink } from "./pages/MagicLink";
import { EmailCode } from "./pages/EmailCode";
import {
  Confirm,
  Invitation,
  Organizations,
  Profile,
  Security,
  Sessions,
  TwoFactorSetup,
} from "./lazy";
import { PageLoading } from "./frame/PageLoading";
import { Suspense } from "react";

/** Every page the app serves, in match order. */
export const AUTH_ROUTES: readonly RouteDef[] = [
  { path: "/", element: <Navigate to="/sign-in" /> },
  { path: "/sign-in", element: <SignIn /> },
  { path: "/sign-up", element: <SignUp /> },
  { path: "/check-email", element: <CheckEmail /> },
  { path: "/forgot-password", element: <ForgotPassword /> },
  { path: "/reset-password", element: <ResetPassword /> },
  { path: "/verify-email", element: <VerifyEmail /> },
  { path: "/sign-out", element: <SignOut /> },
  { path: "/two-factor", element: <TwoFactor /> },
  { path: "/sign-in/link", element: <MagicLink /> },
  { path: "/sign-in/code", element: <EmailCode /> },
  {
    path: "/account",
    element: (
      <Suspense fallback={<PageLoading />}>
        <Profile />
      </Suspense>
    ),
  },
  {
    path: "/account/security",
    element: (
      <Suspense fallback={<PageLoading />}>
        <Security />
      </Suspense>
    ),
  },
  {
    path: "/account/sessions",
    element: (
      <Suspense fallback={<PageLoading />}>
        <Sessions />
      </Suspense>
    ),
  },
  {
    path: "/account/organizations",
    element: (
      <Suspense fallback={<PageLoading />}>
        <Organizations />
      </Suspense>
    ),
  },
  {
    path: "/confirm",
    element: (
      <Suspense fallback={<PageLoading />}>
        <Confirm />
      </Suspense>
    ),
  },
  {
    path: "/accept-invitation/:id",
    element: (
      <Suspense fallback={<PageLoading />}>
        <Invitation />
      </Suspense>
    ),
  },
  {
    path: "/account/two-factor",
    element: (
      <Suspense fallback={<PageLoading />}>
        <TwoFactorSetup />
      </Suspense>
    ),
  },
  { path: "/error", element: <Problem /> },
];
