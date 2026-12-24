/** The probe's English catalogue: the source of the types. */
export const en = {
  greeting: "Hello {name}",
  jobs: "{count, plural, =0 {No jobs} one {# job} other {# jobs}} in {queue}",
  state: "{state, select, failed {Retrying} dead {Dead} other {Waiting}}",
  ran: "Ran on {when, date, medium}",
  place: "{n, selectordinal, one {#st} two {#nd} few {#rd} other {#th}} attempt",
  plain: "Skip to content",
} as const;
export type EnMessages = typeof en;
