/** The words of the account pages: their frame, the profile and the devices signed in. */
import { defineMessages } from "../../kit/i18n/define";

export const accountText = defineMessages("auth.account", {
  /** The accessible name of the account pages' section menu. */
  navLabel: "Your account",
  /** The menu's link to the profile page. */
  profile: "Profile",
  /** The menu's link to the devices signed in. */
  sessions: "Sessions",
  /** The menu's link to the password, e-mail, passkeys and linked accounts. */
  security: "Security",
  /** The menu's link to the organisations. */
  organizations: "Organisations",
  /** The menu's link to the authenticator setup. */
  twoFactor: "Two-factor sign-in",
  /** Said while the pages check whether anyone is signed in. */
  checking: "Checking whether you're signed in",
  /** The sentence of an account page opened while signed out. */
  signInFirst: "Sign in to see your account.",
  /** The button there. */
  signIn: "Sign in",
  /** The sentence when the session could not be read at all. */
  sessionFailed: "We couldn't check whether you're signed in.",
  /** The button that tries that again. */
  retry: "Try again",
});

export const profileText = defineMessages("auth.profile", {
  /** The profile page's heading. */
  title: "Profile",
  /** Its sentence. */
  intro: "How you appear in this app.",
  /** The save button. */
  save: "Save changes",
  /** Said once the changes are saved. */
  saved: "Your profile is saved.",
});

export const sessionsText = defineMessages("auth.sessions", {
  /** The sessions page's heading. */
  title: "Sessions",
  /** Its sentence. */
  intro:
    "The devices signed in to your account. Sign out of any you don't recognise.",
  /** The mark on the session of the browser in use. */
  thisDevice: "This device",
  /** A device, from its browser and system: "Firefox on Linux". */
  device: "{browser} on {system}",
  /** A device whose browser could not be told from what it sent. */
  unknownDevice: "Unknown device",
  /** Where a session came from: the address it signed in from. */
  place: "From {address}",
  /** When no address was recorded. */
  unknownPlace: "Address not recorded",
  /** When it signed in. */
  signedIn: "Signed in {date}",
  /** When it was last used. */
  lastActive: "Last active {date}",
  /** The button that signs one device out. */
  revoke: "Sign out",
  /** That button's accessible name, naming the device. */
  revokeNamed: "Sign out {device}",
  /** The button that signs every other device out. */
  revokeOthers: "Sign out all other devices",
  /** The heading of the empty list, when only this browser is signed in. */
  onlyThis: "Only this device is signed in",
  /** Its sentence. */
  onlyThisBody: "When you sign in somewhere else, that device shows here.",
  /** Said while the list loads. */
  loading: "Loading the devices signed in",
  /** The sentence when the list could not be loaded. */
  failed: "We couldn't load the devices signed in.",
  /** When better-auth lists them only for a recent sign-in: what to do first. */
  stale: "Seeing the devices signed in needs a recent sign-in.",
  /** Said once one device is signed out. */
  revoked: "{device} is signed out.",
  /** Said once every other device is signed out. */
  othersRevoked: "Every other device is signed out.",
  /** The accessible name of the list's pager. */
  pager: "Pages of devices",
});

export const securityText = defineMessages("auth.security", {
  /** The security page's heading. */
  title: "Security",
  /** Its sentence. */
  intro: "How you sign in, and the address we write to.",
  /** The heading of the password section. */
  passwordHeading: "Password",
  /** The label of the current password field. */
  currentPassword: "Current password",
  /** The label of the new password field. */
  newPassword: "New password",
  /** The checkbox that signs every other device out with the change. */
  revokeOthers: "Sign out of all other devices",
  /** The button that changes the password. */
  changePassword: "Change password",
  /** Said once the password is changed. */
  passwordChanged: "Your password is changed.",
  /** The password section's sentence for an account that signs in without one. */
  noPassword: "You sign in without a password.",
  /** The heading of the e-mail section. */
  emailHeading: "E-mail address",
  /** Its sentence, with the address in use. */
  emailCurrent: "We write to {email}.",
  /** The label of the new address field. */
  newEmail: "New e-mail address",
  /** The button that changes it. */
  changeEmail: "Change e-mail",
  /** Shown under the new address when it is the one in use. */
  emailSame: "That's the address you have now.",
  /** Said once the change is asked for. */
  emailSent: "Check {email} for a link that confirms the change.",
  /** The heading of the passkeys section. */
  passkeysHeading: "Passkeys",
  /** The heading of the empty passkey list. */
  noPasskeys: "No passkeys yet",
  /** Its sentence. */
  noPasskeysBody: "Add one to sign in without a password.",
  /** A passkey that has no name. */
  unnamedPasskey: "Passkey",
  /** When a passkey was added. */
  passkeyAdded: "Added {date}",
  /** The button that adds a passkey. */
  addPasskey: "Add a passkey",
  /** The button that removes a passkey. */
  removePasskey: "Remove",
  /** That button's accessible name, naming the passkey. */
  removePasskeyNamed: "Remove {name}",
  /** Said once a passkey is added. */
  passkeyAddedSaid: "Your passkey is added.",
  /** Said once a passkey is removed. */
  passkeyRemoved: "{name} is removed.",
  /** The button that renames a passkey. */
  renamePasskey: "Rename",
  /** That button's accessible name, and the rename form's, naming the passkey. */
  renamePasskeyNamed: "Rename {name}",
  /** The label of the rename form's field. */
  passkeyName: "Passkey name",
  /** An example name there. */
  passkeyNamePlaceholder: "Work laptop",
  /** Said under the field when it is left blank. */
  passkeyNameRequired: "Enter a name for the passkey.",
  /** The button that saves the new name. */
  savePasskeyName: "Save name",
  /** The button that closes the rename form unchanged. */
  cancelRename: "Cancel",
  /** Said once a passkey is renamed. */
  passkeyRenamed: "The passkey is now called {name}.",
  /** Said when the browser's passkey prompt was closed. */
  passkeyCancelled: "The passkey prompt was closed before it finished.",
  /** Said while the passkeys load. */
  passkeysLoading: "Loading your passkeys",
  /** The heading of the linked accounts section. */
  linkedHeading: "Linked accounts",
  /** Its sentence. */
  linkedIntro: "Other services you can sign in with.",
  /** The mark on a linked service. */
  linked: "Linked",
  /** The button that links a service. */
  link: "Link {provider}",
  /** The button that unlinks one. */
  unlink: "Unlink {provider}",
  /** Said once a service is unlinked. */
  unlinked: "{provider} is unlinked.",
  /** Said while the linked accounts load. */
  linkedLoading: "Loading your linked accounts",
  /** The sentence when they could not be loaded. */
  linkedFailed: "We couldn't load your linked accounts.",
  /** The link offered when a change needs a recent sign-in. */
  signInAgain: "Sign in again",
});

export const organizationsText = defineMessages("auth.organizations", {
  /** The organisations page's heading. */
  title: "Organisations",
  /** Its sentence. */
  intro:
    "The organisations you belong to. The active one is the one this app works in.",
  /** The mark on the active organisation. */
  active: "Active",
  /** The button that makes an organisation the active one. */
  switchTo: "Switch to {name}",
  /** Said once the active organisation changed. */
  switched: "{name} is now active.",
  /** The heading of the empty list. */
  none: "You're not in an organisation yet",
  /** Its sentence. */
  noneBody: "When someone invites you, the invitation shows here.",
  /** The heading of the invitations waiting for an answer. */
  invitationsHeading: "Invitations",
  /** One invitation: the organisation and the role offered. */
  invitation: "{organization} invites you as {role}.",
  /** The button that accepts one. */
  accept: "Accept",
  /** Its accessible name. */
  acceptNamed: "Accept the invitation to {organization}",
  /** The button that declines one. */
  decline: "Decline",
  /** Its accessible name. */
  declineNamed: "Decline the invitation to {organization}",
  /** Said once one is accepted. */
  accepted: "You've joined {organization}.",
  /** Said once one is declined. */
  declined: "The invitation to {organization} is declined.",
  /** Said in place of the invitations when better-auth keeps them from an account whose address is not confirmed. */
  invitationsNeedVerifiedEmail:
    "Confirm your e-mail address to see the invitations sent to it.",
  /** Said while the list loads. */
  loading: "Loading your organisations",
  /** The sentence when it could not be loaded. */
  failed: "We couldn't load your organisations.",
});

export const invitationText = defineMessages("auth.invitation", {
  /** The invitation page's heading. */
  title: "Join {organization}",
  /** Its heading before the invitation is read. */
  loadingTitle: "Invitation",
  /** Said while it is read. */
  loading: "Reading the invitation",
  /** Its sentence: who invited, and the role. */
  intro: "{inviter} invited you to join as {role}.",
  /** The button that accepts it. */
  accept: "Join {organization}",
  /** The button that declines it. */
  decline: "Decline",
  /** The heading once accepted. */
  acceptedTitle: "You've joined {organization}",
  /** The heading once declined. */
  declinedTitle: "Invitation declined",
  /** The sentence once declined. */
  declinedBody:
    "You won't join {organization}. Whoever invited you can send another invitation.",
  /** The link on to the app. */
  continue: "Continue",
  /** The heading of an invitation that cannot be read. */
  goneTitle: "This invitation can't be used",
  /** Its sentence. */
  goneBody:
    "It may have expired, been answered already, or been sent to another address. Ask for a new one.",
  /** The heading when better-auth keeps the invitation from an account whose address is not confirmed. */
  unverifiedTitle: "Confirm your e-mail address first",
  /** Its sentence. */
  unverifiedBody:
    "Invitations are shown only to a confirmed address. Use the link we e-mailed you, then open this invitation again.",
  /** The sentence when signed out. */
  signInFirst:
    "Sign in to answer this invitation. You'll come back here after.",
  /** The button there. */
  signIn: "Sign in",
  /** The link to create an account there. */
  signUp: "Create an account",
});
