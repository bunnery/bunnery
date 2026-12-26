/**
 * `@bunnery/ui/auth/embed`: the sign-in pages for a host's own React 19
 * app, as source its bundler builds with the host's React (`react`,
 * `react-dom` and `@bunnery/client` are optional peers of this entry). The
 * prebuilt `/auth/mount` is the same core with React bundled in. No
 * stylesheet and nothing run at load; the host links
 * `@bunnery/ui/auth/mount.css`. Its types are `lib/auth/embed.ts`'s.
 */
export { AuthUi } from "./AuthUiEmbed";
export { useAuthUi } from "./single/context";
export { AuthUiProvider } from "./single/core";
export {
  ForgotPasswordForm,
  MagicLinkForm,
  ResetPasswordForm,
  SignInForm,
  SignUpForm,
  TwoFactorForm,
  VerifyEmail,
} from "./single/forms";
export {
  AcceptInvitation,
  AccountProfile,
  AccountSecurity,
  AccountSessions,
  ConfirmIdentity,
  Organizations,
  TwoFactorSetup,
} from "./single/account";
export type {
  AcceptInvitationProps,
  AuthCaptchaModule,
  AuthCaptchaProps,
  AuthPageName,
  AuthPageProps,
  AuthUiHrefs,
  AuthUiProps,
  AuthUiProviderProps,
  AuthUiSession,
  AuthUiState,
} from "../../lib/auth/embed.ts";
export type {
  AuthLeaveDetail,
  AuthMountOptions,
} from "../../lib/auth/mount.ts";
export type { AuthUiConfig } from "../../lib/auth/browser/config.ts";
export type {
  HostColorScheme,
  MountLayoutOptions,
  MountOptions,
  MountTheme,
  UiShell,
} from "../../lib/kit/browser/mount.ts";
