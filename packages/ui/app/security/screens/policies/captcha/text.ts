/** The text of the policy editor's CAPTCHA tab and its rule editor. */
import { defineMessages } from "../../../../kit/i18n/define";

/** The CAPTCHA tab's messages. */
export const CAPTCHA_TEXT = defineMessages("security.captcha", {
  /** The tab's opening line. */
  intro:
    "Ask for a CAPTCHA on the requests a rule covers, checked before the handler runs. The first rule that covers a request applies. Providers and their keys stay in each service's code; a rule names one.",
  /** The heading over the providers the agents report. */
  providersHeading: "Providers the services report",
  /** No agent reports a provider. */
  providersNone:
    "No agent reports a CAPTCHA provider yet. A rule still saves; a service refuses the policy if it names a provider that service does not have.",
  /** The providers could not be read. */
  providersError: "The agents' providers could not be read",
  /** Loading the providers. */
  providersLoading: "Loading the providers",
  /** What a provider's answers carry, beside its name. */
  providerCarries:
    "{score, select, true {{action, select, true {score and action} other {score}}} other {{action, select, true {action} other {pass or fail}}}}",
  /** The rules table's name. */
  rulesLabel: "CAPTCHA rules",
  /** The empty state's title. */
  emptyTitle: "No CAPTCHA rule here",
  /** The empty state's text, with the add action beside it. */
  emptyText:
    "Add a rule to ask for a token on a sign-in, a sign-up or a form, always or after failed attempts.",
  /** The empty state's text for an operator who may not edit. */
  emptyReadOnly: "This scope's policy asks for no CAPTCHA.",
  /** Adds a rule. */
  add: "Add a rule",
  /** A column: the rule's id. */
  colRule: "Rule",
  /** A column: what it covers. */
  colCovers: "Covers",
  /** A column: its providers. */
  colProviders: "Providers",
  /** A column: when it asks. */
  colAsks: "Asks",
  /** A column: its mode. */
  colMode: "Mode",
  /** A column: the actions. */
  colActions: "Actions",
  /** A rule covering a profile. */
  coversProfile: "Routes marked {profile}",
  /** A rule covering a condition. */
  coversWhen: "Requests matching {when}",
  /** A rule covering both. */
  coversBoth: "Routes marked {profile}, matching {when}",
  /** `require: "always"`. */
  askAlways: "Every request",
  /** `require: { afterFailures }`. */
  askAfterFailures:
    "After {count, plural, one {# failed sign-in} other {# failed sign-ins}} in {window}, for {duration}",
  /** `require: "onRisk"`. */
  askOnRisk: "When the risk reaches {riskAt}",
  /** `require: "onChallenge"`. */
  askOnChallenge: "Instead of a challenge page",
  /** Enforced. */
  modeEnforce: "Enforced",
  /** Dry run. */
  modeDryRun: "Dry run",
  /** Off. */
  modeOff: "Off",
  /** A rule the scopes below cannot change. */
  lockedBadge: "Locked below",
  /** Edits a rule. */
  edit: "Edit",
  /** Removes a rule. */
  remove: "Remove",
  /** Moves a rule up. */
  moveUp: "Move {rule} up",
  /** Moves a rule down. */
  moveDown: "Move {rule} down",
  /** The inherited rules' heading. */
  inheritedHeading: "Inherited",
  /** The inherited rules' table name. */
  inheritedLabel: "Inherited CAPTCHA rules",
  /** A column: where an inherited rule comes from. */
  colFrom: "From",
  /** An inherited rule's lock. */
  lockedInherited: "Locked",
  /** The rules' pager's name. */
  pagerLabel: "CAPTCHA rule pages",
  /** The heading over the token settings. */
  tokenHeading: "Where the token is read",
  /** The token settings' hint. */
  tokenHint:
    "The first present wins: the header, the provider's own form field, then a JSON body's field.",
  /** The header field's label. */
  tokenHeader: "Header",
  /** Its hint. */
  tokenHeaderHint: "Empty for the default, x-captcha-response.",
  /** Turns the header off. */
  tokenHeaderOff: "Read no header",
  /** The form field's checkbox. */
  tokenField:
    "Read the provider's own form field (cf-turnstile-response, g-recaptcha-response, …)",
  /** The JSON field's label. */
  tokenJson: "JSON field",
  /** Its hint. */
  tokenJsonHint: "Empty for the default, captchaToken.",
  /** Turns the JSON field off. */
  tokenJsonOff: "Read no JSON field",
  /** The dialog's title for a new rule. */
  dialogNew: "New CAPTCHA rule",
  /** The dialog's title for a rule. */
  dialogEdit: "Edit {rule}",
  /** The dialog's description. */
  dialogDescription:
    "Changes go into the draft when you apply them; save the draft to keep them.",
  /** Applies the edit. */
  apply: "Apply",
  /** Cancels the edit. */
  cancel: "Cancel",
  /** The id field. */
  fieldId: "Id",
  /** The covers fieldset. */
  fieldsetCovers: "What it covers",
  /** The covers hint. */
  coversHint: "A route profile, a request condition, or both.",
  /** The profile field. */
  fieldProfile: "Route profile",
  /** Its hint. */
  profileHint:
    "Routes the app marks with securityProfile(), such as login or signup.",
  /** Turns the condition on. */
  fieldUseWhen: "Match a request condition",
  /** The providers fieldset. */
  fieldsetProvider: "Provider",
  /** The provider field. */
  fieldProvider: "Provider",
  /** The provider select's empty option. */
  chooseProvider: "Choose a provider",
  /** The provider field's hint. */
  providerHint: "Its name in the services' captchaProviders().",
  /** The alternatives field. */
  fieldAlternatives: "Alternatives",
  /** Its hint. */
  alternativesHint:
    "Other providers a client may solve instead, in order, separated by commas.",
  /** The action field. */
  fieldAction: "Action",
  /** Its hint. */
  actionHint:
    "The action the widget is rendered with, checked against the answer (reCAPTCHA, Turnstile).",
  /** The score field. */
  fieldMinScore: "Lowest passing score",
  /** Its hint. */
  minScoreHint:
    "From 0 (a bot) to 1 (a person); 0.5 is reCAPTCHA's usual start. Only for a provider with scores.",
  /** The escalate checkbox. */
  fieldEscalate: "Ask for a second provider on a middling score",
  /** The escalate threshold. */
  fieldEscalateBelow: "Escalate below",
  /** The escalate provider. */
  fieldEscalateTo: "Escalate to",
  /** The escalate select's empty option. */
  chooseEscalateTo: "Choose a provider",
  /** The when fieldset. */
  fieldsetRequire: "When it asks",
  /** The require select. */
  fieldRequire: "Asks",
  /** Asks always. */
  requireAlways: "Every request it covers",
  /** Asks after failures. */
  requireAfterFailures: "After failed sign-ins",
  /** Asks on risk. */
  requireOnRisk: "When the request's risk is high",
  /** Asks instead of a challenge. */
  requireOnChallenge: "Instead of a challenge page",
  /** The failures field. */
  fieldAfterFailures: "Failures",
  /** The window field. */
  fieldWindow: "Within",
  /** The duration field. */
  fieldFor: "Then ask for",
  /** The by select. */
  fieldBy: "Counted per",
  /** Per address. */
  byAddress: "Client address",
  /** Per username. */
  byUsername: "Username",
  /** Per both. */
  byBoth: "Address and username, each on its own",
  /** The risk field. */
  fieldRiskAt: "Risk at least",
  /** Its hint. */
  riskAtHint:
    "The request's risk from the bot signals and its hits, above 0, at most 1000.",
  /** The outages fieldset. */
  fieldsetOutage: "When the provider is down",
  /** The outage select. */
  fieldOnUnavailable: "Then",
  /** Closed. */
  unavailableClosed: "Refuse the request (503)",
  /** Open. */
  unavailableOpen: "Let it through unverified",
  /** Fallback. */
  unavailableFallback: "Ask for another provider",
  /** The fallback field. */
  fieldFallback: "Fallback provider",
  /** The fallback select's empty option. */
  chooseFallback: "Choose a provider",
  /** The remember field. */
  fieldRemember: "Remember a pass for",
  /** Its hint. */
  rememberHint: "Empty to ask every time, which sign-in wants.",
  /** The mode field. */
  fieldMode: "Mode",
  /** Dry run's hint. */
  modeHint:
    "A dry run checks a token when there is one and records the outcome, never refusing.",
  /** The lock checkbox. */
  fieldLocked: "Locked: the scopes below cannot override or turn it off",
  /** The errors' summary. */
  errorsSummary: "Fix the fields marked to apply the rule.",
  /** An id that is not one. */
  errId:
    "Use 1 to 64 letters, digits, _, . and -, starting with a letter or digit.",
  /** An id another rule has. */
  errIdTaken: "Another rule here has this id.",
  /** Neither profile nor condition. */
  errCovers:
    "Name a profile or match a condition: a rule with neither would ask every request.",
  /** A bad profile. */
  errProfile: "A profile's name is 1 to 64 letters, digits, _, . and -.",
  /** A condition that does not convert. */
  errWhen: "{problem}",
  /** A bad provider name. */
  errProviderName: "Name a provider: 1 to 64 letters, digits, _, . and -.",
  /** Too many alternatives. */
  errAlternativesMany: "A rule lists at most 5 providers.",
  /** A provider listed twice. */
  errAlternativesTwice: "{provider} is listed twice.",
  /** A provider the services do not report. */
  errProviderUnknown:
    "No service reports {provider}; a service without it refuses the policy.",
  /** A bad action. */
  errAction: "Use 1 to 100 letters, digits, / and _.",
  /** Action on a provider without one. */
  errActionUnsupported: "{provider} answers name no action.",
  /** A bad score. */
  errScore: "Enter a number from 0 to 1.",
  /** Score on a provider without one. */
  errScoreUnsupported: "{provider} answers carry no score.",
  /** A bad escalate threshold. */
  errEscalateBelow: "Enter a number above 0, at most 1.",
  /** Escalate at or under minScore. */
  errEscalateAboveMin: "Enter a number above the lowest passing score ({min}).",
  /** A whole number out of range. */
  errFailures: "Enter a whole number from 1 to 1000.",
  /** A bad duration. */
  errDuration:
    "Enter a duration from a second to 30 days, such as 15m or 1h 30m.",
  /** A bad risk. */
  errRiskAt: "Enter a number above 0, at most 1000.",
  /** A bad header. */
  errHeader: "Use a lower-case header name of up to 64 characters.",
  /** A bad JSON field. */
  errJsonField: "Use 1 to 64 letters, digits, _, . and -.",
  /** The save's issues on a rule. */
  issuesLabel: "Problems the last save found in {rule}",
  /** The id field's example. */
  phId: "e.g. signup-captcha",
  /** The profile field's example. */
  phProfile: "e.g. signup",
  /** The provider field's example. */
  phProvider: "e.g. turnstile",
  /** The alternatives field's example. */
  phAlternatives: "e.g. pow, hcaptcha",
  /** The action field's example. */
  phAction: "e.g. signup",
  /** The score field's example. */
  phMinScore: "e.g. 0.5",
  /** The escalation threshold's example. */
  phEscalateBelow: "e.g. 0.7",
  /** The escalation provider's example. */
  phEscalateTo: "e.g. pow",
  /** The failures field's example. */
  phAfterFailures: "e.g. 3",
  /** A duration field's example. */
  phDuration: "e.g. 15m",
  /** The risk field's example. */
  phRiskAt: "e.g. 60",
  /** The fallback field's example. */
  phFallback: "e.g. pow",
  /** The remember field's example. */
  phRemember: "e.g. 10m",
  /** The header field's example. */
  phHeader: "e.g. x-captcha-response",
  /** The JSON field's example. */
  phJsonField: "e.g. captchaToken",
  /** A provider option in a select: its name and kind. */
  providerOption: "{provider} ({kind})",
});

/** The keys of {@link CAPTCHA_TEXT}. */
export type CaptchaTextKey = keyof typeof CAPTCHA_TEXT.messages;
