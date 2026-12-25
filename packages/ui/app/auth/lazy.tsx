/**
 * The pages loaded on demand, each in a chunk of its own: the authenticator
 * setup (with the QR encoder) and the account pages are not in the entry
 * every sign-in loads. The
 * DOM tests preload every dynamic import named here.
 */
import { lazy } from "react";

/** The authenticator setup page. */
export const TwoFactorSetup = lazy(() =>
  import("./pages/TwoFactorSetup").then((module) => ({
    default: module.TwoFactorSetup,
  })),
);

/** The profile page. */
export const Profile = lazy(() =>
  import("./account/Profile").then((module) => ({ default: module.Profile })),
);

/** The sessions page. */
export const Sessions = lazy(() =>
  import("./account/Sessions").then((module) => ({
    default: module.Sessions,
  })),
);

/** The security page. */
export const Security = lazy(() =>
  import("./account/Security").then((module) => ({
    default: module.Security,
  })),
);

/** The organisations page. */
export const Organizations = lazy(() =>
  import("./account/Organizations").then((module) => ({
    default: module.Organizations,
  })),
);

/** The invitation page. */
export const Invitation = lazy(() =>
  import("./account/Invitation").then((module) => ({
    default: module.Invitation,
  })),
);
