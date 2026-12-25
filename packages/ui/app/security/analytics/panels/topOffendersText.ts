/** The top offenders panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Top offenders. */
export const TOP_OFFENDERS_TEXT = defineMessages(
  "security.analyticsOffenders",
  {
    /** The panel's title, and its table's accessible name. */
    title: "Top offenders",
    /** The spinner's label while it loads. */
    loading: "Loading top offenders",
    /** The subject kind selector's accessible name. */
    kindLabel: "Subject kind",
    /** Shown when nothing was refused in the range. */
    empty: "No refusals in this range.",
    /** The column of each subject's refusals. */
    refusedColumn: "Refused",
    /** The column of each subject's refusals by hour. */
    byHourColumn: "By hour",
    /** The column of an address's highest offence score. */
    scoreColumn: "Highest score",
    /** The column of whether a ban is in force. */
    banColumn: "Ban",
    /** The actions column's hidden header. */
    actionsColumn: "Actions",
    /** A sparkline's accessible name; `subject` is the address or key. */
    sparkLabel: "{subject}: refusals by hour",
    /** A cell with no value. */
    none: "—",
    /** The ban column of a subject banned now. */
    banned: "Banned",
    /** The link to the ban form, pre-filled. */
    ban: "Ban",
    /** The link to the allow-list form, pre-filled. */
    allow: "Allow",
  },
);
