/**
 * The pages loaded on demand, each in a chunk of its own: the authenticator
 * setup (with the QR encoder) is not in the entry every sign-in loads. The
 * DOM tests preload every dynamic import named here.
 */
import { lazy } from "react";

/** The authenticator setup page. */
export const TwoFactorSetup = lazy(() =>
  import("./pages/TwoFactorSetup").then((module) => ({
    default: module.TwoFactorSetup,
  })),
);
