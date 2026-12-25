/** Subjects' kinds and their labels (`Subject.tsx` renders them). */
import { defineMessages } from "../../kit/i18n";

/** A subject's kinds. */
export type SubjectKind =
  "ip" | "cidr" | "user" | "apiKey" | "username" | "country" | "asn";

/** Each kind's label, keyed by the kind. */
export const SUBJECT_TEXT = defineMessages("security.subject", {
  /** The label of a single address. */
  ip: "Address",
  /** The label of an address range (a CIDR). */
  cidr: "Range",
  /** The label of a user account's key (its hash, never the id). */
  user: "User key",
  /** The label of an API key's key (its hash, never the key). */
  apiKey: "API key key",
  /** The label of a username's key (its hash, never the name). */
  username: "Username key",
  /** The label of a country. */
  country: "Country",
  /** The label of an autonomous system number. */
  asn: "ASN",
});

/**
 * Each kind's label in English: the catalogue's own messages, for a screen
 * not yet reading {@link SUBJECT_TEXT} with `useText`.
 */
export const SUBJECT_LABELS: Readonly<Record<SubjectKind, string>> =
  SUBJECT_TEXT.messages;
