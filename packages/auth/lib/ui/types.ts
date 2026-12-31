/**
 * The description of a better-auth instance that sign-in pages read: plain
 * JSON, no secret and no function, versioned. `describeAuth()` builds it;
 * @bunnery/ui's sign-in pages mirror the shape and check its version.
 */

/** The kinds of field a sign-up or profile form can show. */
type FieldType =
  | "text"
  | "textarea"
  | "email"
  | "url"
  | "tel"
  | "integer"
  | "number"
  | "boolean"
  | "select"
  | "multiselect"
  | "date";

/** A value a field holds, as JSON. */
type FieldValue = string | number | boolean | readonly string[];

/**
 * The message for each rule a field can break, already worded (an app's own
 * replacement, or the default for its label and limits), in English. The
 * page shows the same text the server answers with, unless the app named a
 * translation key for the rule (`messageKeys`) that the reader's language has.
 */
interface FieldMessages {
  /** Shown when a required field is empty (for a checkbox: not checked). */
  readonly required: string;
  /** Shown when the value is not of the field's type or format, or not one of its options. */
  readonly type: string;
  /** Shown when a text is shorter than `minLength`. */
  readonly minLength: string;
  /** Shown when a text is longer than `maxLength`. */
  readonly maxLength: string;
  /** Shown when a text does not match `pattern`. */
  readonly pattern: string;
  /** Shown when a number or date is below `min`. */
  readonly min: string;
  /** Shown when a number or date is above `max`. */
  readonly max: string;
  /** Shown when a number is not a multiple of `step` above `min`. */
  readonly step: string;
  /** Shown when another user already has the value (`unique`). */
  readonly unique: string;
}

/**
 * One of the app's own user fields, as a sign-up or profile form shows and
 * checks it. Its rules are the ones the server enforces (`enforced`), never
 * more.
 */
export interface AuthUiField {
  /** The field's key on the user, as better-auth stores it (`company`). */
  readonly name: string;
  /** How the form shows it, and the type its value must have. */
  readonly type: FieldType;
  /** The label beside the input (`Company`). */
  readonly label: string;
  /** A realistic example in the expected format, or `null` when none is known. */
  readonly placeholder: string | null;
  /** Help text under the input, or `null`. */
  readonly help: string | null;
  /** Whether sign-up needs a value (a checkbox: needs it checked). */
  readonly required: boolean;
  /** The value the form starts with, or `null`. */
  readonly defaultValue: FieldValue | null;
  /** The choices of a `select` or `multiselect`, in order; `null` for other types. */
  readonly options:
    | readonly {
        /** The stored value. */
        readonly value: string;
        /** What the person reads. */
        readonly label: string;
      }[]
    | null;
  /** The fewest characters a text may have (counted in code points), or `null`. */
  readonly minLength: number | null;
  /** The most characters a text may have (counted in code points), or `null`. */
  readonly maxLength: number | null;
  /** A regular expression (its source, tested with the `u` flag, unanchored) a text must match, or `null`. */
  readonly pattern: string | null;
  /** The smallest number, or the earliest date (`YYYY-MM-DD`), or `null`. */
  readonly min: number | string | null;
  /** The largest number, or the latest date (`YYYY-MM-DD`), or `null`. */
  readonly max: number | string | null;
  /** A number's step above `min` (or above 0), or `null`. */
  readonly step: number | null;
  /** Whether no other user may have the same value; the server checks it. */
  readonly unique: boolean;
  /** Whether the sign-up form shows it. */
  readonly signUp: boolean;
  /** Whether the profile page lets the person change it (`"edit"`), only shows it (`"show"`), or leaves it out (`false`). */
  readonly profile: "edit" | "show" | false;
  /** The input's `autocomplete` token, or `null`. */
  readonly autocomplete: string | null;
  /** The input's `inputmode`, or `null`. */
  readonly inputMode: string | null;
  /**
   * Whether the server enforces the rules above. `false` for a field declared
   * without a validator, which better-auth stores whatever its value: the
   * form then checks only the type.
   */
  readonly enforced: boolean;
  /** The message of each rule. */
  readonly messages: FieldMessages;
  /**
   * The translation key the app named for a rule's message (`authFields()`'s
   * `messages: { maxLength: { key: "app.fields.companyTooLong" } }`), by
   * rule; absent when it named none. A page shows the key's text in its
   * reader's language, given the rule's values as arguments, and the rule's
   * message in `messages` where the language has no text for it. The server
   * answers the same key beside the English.
   */
  readonly messageKeys?: Partial<Record<keyof FieldMessages, string>>;
}

/** A social or OAuth provider the sign-in page offers. */
interface SocialProvider {
  /** better-auth's provider id (`github`). */
  readonly id: string;
  /** The provider's name as people know it (`GitHub`). */
  readonly name: string;
  /** `"social"` for a built-in provider (`/sign-in/social`), `"oauth2"` for generic OAuth's (`/sign-in/oauth2`). */
  readonly kind: "social" | "oauth2";
}

/**
 * What the sign-in pages need to know about a better-auth instance: which
 * ways in it serves, its password rules, its sign-up fields, and which
 * account pages it supports. Plain JSON, with no secret and no function.
 */
export interface AuthUiDescription {
  /** The shape's version; a reader refuses one it does not know. Currently `1`. */
  readonly version: 1;
  /** better-auth's base URL as the browser calls it: a path on the page's origin (`/api/auth`), or an absolute URL. */
  readonly authBase: string;
  /** The ways to sign in. */
  readonly signIn: {
    /** E-mail and password (`emailAndPassword.enabled`). */
    readonly email: boolean;
    /** A username and password (the `username` plugin). */
    readonly username: boolean;
    /** A phone number (the `phone-number` plugin). */
    readonly phone: boolean;
    /** A link sent by e-mail (the `magic-link` plugin). */
    readonly magicLink: boolean;
    /** A code sent by e-mail (the `email-otp` plugin). */
    readonly emailCode: boolean;
    /** A passkey (the `passkey` plugin). */
    readonly passkey: boolean;
    /** The social and OAuth providers, in the order the app configured them. */
    readonly social: readonly SocialProvider[];
    /** The `last-login-method` plugin's cookie name, or `null` without the plugin. */
    readonly lastMethodCookie: string | null;
  };
  /** Creating an account with an e-mail and password. */
  readonly signUp: {
    /** Whether `/sign-up/email` is served. */
    readonly enabled: boolean;
    /** Whether a new account must confirm its e-mail before signing in. */
    readonly verifyEmail: boolean;
    /** The app's own fields the sign-up form shows, in order. */
    readonly fields: readonly AuthUiField[];
  };
  /** The password rules, and whether a forgotten one can be reset. */
  readonly password: {
    /** The fewest characters a password may have. */
    readonly minLength: number;
    /** The most characters a password may have. */
    readonly maxLength: number;
    /** Whether a reset link can be requested (`sendResetPassword` is set). */
    readonly reset: boolean;
  };
  /** E-mail verification. */
  readonly emailVerification: {
    /** Whether verification e-mails are sent (`sendVerificationEmail` is set). */
    readonly enabled: boolean;
    /** Whether one can be sent again on request. */
    readonly resend: boolean;
  };
  /** The `two-factor` plugin. */
  readonly twoFactor: {
    /** Whether the plugin is on. */
    readonly enabled: boolean;
    /** Whether a code can be sent by e-mail or text (`otpOptions.sendOTP`). */
    readonly otp: boolean;
    /** Whether backup codes are offered. */
    readonly backupCodes: boolean;
    /** The issuer an authenticator app shows, or `null` for better-auth's default (the app's name). */
    readonly issuer: string | null;
  };
  /** The account pages. */
  readonly account: {
    /** The app's own fields the profile page shows, in order. */
    readonly profileFields: readonly AuthUiField[];
    /**
     * Whether the e-mail can be changed: `user.changeEmail.enabled`, with
     * `emailVerification.sendVerificationEmail` set or
     * `user.changeEmail.updateEmailWithoutVerification` on, without which
     * better-auth refuses every change.
     */
    readonly changeEmail: boolean;
    /** Whether the account can be deleted (`user.deleteUser.enabled`). */
    readonly deleteUser: boolean;
    /** Whether a social account can be linked. */
    readonly linkSocial: boolean;
    /** Whether passkeys can be added and removed. */
    readonly passkeys: boolean;
    /** How old a session may be, in seconds, before a sensitive change asks to confirm it's you (`session.freshAge`). */
    readonly freshAgeSeconds: number;
  };
  /** The `organization` plugin. */
  readonly organization: {
    /** Whether the plugin is on. */
    readonly enabled: boolean;
    /** Whether a user may create an organisation. */
    readonly allowCreate: boolean;
  };
  /** better-auth's `captcha` plugin, or `null` without it. */
  readonly captcha: {
    /** The provider's id (`cloudflare-turnstile`). */
    readonly provider: string;
    /** The site key the widget needs, when the plugin's options carry one. */
    readonly siteKey: string | null;
    /**
     * The action the widget's token must be made for (the plugin's
     * `expectedAction`, Turnstile and reCAPTCHA v3), or `null` when the
     * plugin checks none.
     */
    readonly action: string | null;
    /** The better-auth paths that need a token. */
    readonly endpoints: readonly string[];
  } | null;
}
