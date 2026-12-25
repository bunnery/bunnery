/** The lists screen's text (`/lists`): the screen, its CSV import dialog, and the import's problems. */
import { defineMessages } from "../../../kit/i18n";

/** The lists screen's messages. */
export const LISTS_TEXT = defineMessages("security.lists", {
  /** A kind filter choice: addresses and ranges. */
  kindIp: "IP/CIDR",
  /** A kind filter choice: user entries. */
  kindUser: "User",
  /** A kind filter choice: API key entries. */
  kindApiKey: "API key",
  /** A kind filter choice: autonomous system numbers. */
  kindAsn: "ASN",
  /** A kind filter choice: countries. */
  kindCountry: "Country",
  /** The expiry filter's choice of every entry. */
  anyExpiry: "Any expiry",
  /** The expiry filter's choice of the entries that expire and have not yet. */
  expiring: "Expires",
  /** The expiry filter's choice of the entries that never expire. */
  permanent: "Never expires",
  /** The expiry filter's choice of the entries already expired. */
  expired: "Expired",
  /** The origin filter's choice of every entry. */
  anyScope: "Any scope",
  /** The origin filter's choice of the scope's own entries. */
  thisScope: "This scope",
  /** The origin filter's choice of the entries from the scopes above. */
  inherited: "Inherited",
  /** The spinner while the lists load. */
  loading: "Loading the lists",
  /** The error view's title when the lists could not be read. */
  loadFailed: "Could not read the lists",
  /**
   * The saved draft against the published version. `added`, `removed` and
   * `changed` count entries; `others` is `changed` when settings outside
   * the lists changed too.
   */
  diff: "Against the published version: {added, plural, one {# entry} other {# entries}} added, {removed, number} removed, {changed, number} changed{others, select, changed {; other policy settings changed too} other {}}.",
  /** The saved draft is the published version. */
  noDiff: "The draft matches the published version.",
  /** The toast after the unsaved changes are saved as the draft. */
  draftSaved: "Draft saved",
  /** The toast after a publish; `number` is the version's number. */
  published: "Published version {number}",
  /** The toast when an export left out entries; `count` is how many (account ids typed and not yet keyed). */
  notExported:
    "{count, plural, one {# entry} other {# entries}} not exported: an account id not yet keyed",
  /** The page title; `scope` is the scope's label (`Global`, `Service checkout`). */
  title: "Lists: {scope}",
  /** The badge beside the title while the scope has a draft. */
  draft: "Draft",
  /** The export button. */
  exportCsv: "Export CSV",
  /** The import button. */
  importCsv: "Import CSV",
  /** The link to the new-entry form. */
  addEntry: "Add entry",
  /** The unsaved changes; `added` and `removed` count entries. */
  unsaved:
    "<strong>Unsaved changes:</strong> {added, plural, one {# entry} other {# entries}} to add, {removed, number} to remove.",
  /** The button saving the unsaved changes as the draft. */
  saveDraft: "Save draft",
  /** The save button while the draft is saved. */
  saving: "Saving…",
  /** The button dropping the unsaved changes. */
  discardChanges: "Discard changes",
  /** Where the entries come from when the scope has neither a version nor a draft. */
  nothingPublished: "Nothing published yet, and no draft.",
  /** Where the entries come from without a draft; `number` is the published version's number. */
  showingPublished:
    "Showing published version {number}. Changes are saved as a draft first.",
  /**
   * The saved draft, before anything was published. `revision` is its
   * revision, the `by` tag holds who saved it (their name, else their id), and `<diff>` wraps `summary`, what it
   * changes.
   */
  savedDraftUnpublished:
    "<strong>Saved draft</strong> (revision {revision}, by <by></by>; nothing published yet). <diff>{summary}</diff>",
  /**
   * The saved draft over a published version. `revision` is its revision,
   * the `by` tag holds who saved it (their name, else their id), `number`
   * the version's number, and `<diff>` wraps
   * `summary`, what it changes.
   */
  savedDraft:
    "<strong>Saved draft</strong> (revision {revision}, by <by></by>, over version {number}). <diff>{summary}</diff>",
  /** The button publishing the saved draft. */
  publish: "Publish",
  /** The button deleting the saved draft, and the confirm's button. */
  discardDraft: "Discard draft",
  /** The conflict banner's title when another save went first. */
  draftConflictTitle: "The draft changed since you read it.",
  /** The conflict banner's title when another publish went first. */
  headConflictTitle: "The published version changed since you read it.",
  /** The conflict banner's text when another save went first. */
  draftConflictDetail:
    "Another change was saved first. Reload to see it; your unsaved changes are dropped.",
  /** The conflict banner's text when another publish went first. */
  headConflictDetail:
    "Another publish went first. Reload, check the draft against the new version, and publish again.",
  /** The conflict banner's button. */
  reload: "Reload",
  /** The banner's title when the save failed. */
  saveFailed: "Could not save the draft",
  /**
   * The notice after a publish opened a two-person approval. `id` is the
   * approval's id, `status` its status, `expires` when it expires (an ISO
   * 8601 timestamp).
   */
  approvalOpened:
    "<strong>Approval {id} opened</strong> ({status}): a second operator must approve this publish before it goes out. It expires {expires}.",
  /** What the approval names as dangerous; `items` lists them, separated by semicolons. */
  approvalDangerous: "Dangerous: {items}",
  /** The button closing the approval notice. */
  dismiss: "Dismiss",
  /** The banner's title when the entries inherited from the scopes above could not be read. */
  inheritedFailed: "Could not read the inherited entries",
  /** The filter bar's name, read by screen readers. */
  filters: "Filters",
  /** The search field's label. */
  search: "Search by value",
  /** The search field's example placeholder. */
  searchPlaceholder: "203.0.113.7, a key, KP, 13335",
  /** The kind filter's label. */
  kind: "Kind",
  /** The kind filter's empty first choice. */
  chooseKind: "Choose a kind",
  /** The kind filter's choice of every kind. */
  anyKind: "Any kind",
  /** The action filter's label, and the table's action column. */
  action: "Action",
  /** The action filter's empty first choice. */
  chooseAction: "Choose an action",
  /** The action filter's choice of every action. */
  anyAction: "Any action",
  /** The expiry filter's label. */
  expiry: "Expiry",
  /** The expiry filter's empty first choice. */
  chooseExpiry: "Choose an expiry",
  /** The origin filter's label, and the table's origin column. */
  origin: "Origin",
  /** The origin filter's empty first choice. */
  chooseOrigin: "Choose an origin",
  /** The empty list's title when the scope lists nothing. */
  empty: "No entries",
  /** The empty list's title when filters hide every entry. */
  noMatch: "No entries match",
  /** The empty list's text when the scope lists nothing. */
  emptyDetail: "This scope lists no address, account, country or ASN.",
  /** The empty list's text when filters hide every entry. */
  noMatchDetail: "Change the filters or the search.",
  /** The table's name; `scope` is the scope's label (`Global`, `Service checkout`). */
  table: "List entries of {scope}",
  /** The table's subject column. */
  colSubject: "Subject",
  /** The table's override column, and its value for an overriding entry. */
  colOverride: "Override",
  /** The table's locked column, and the badge of a locked entry. */
  colLocked: "Locked",
  /** The table's mode column. */
  colMode: "Mode",
  /** The table's paths column. */
  colPaths: "Paths",
  /** The table's expiry column. */
  colExpires: "Expires",
  /** The table's reason column. */
  colReason: "Reason",
  /** The table's last column's name, read by screen readers: the row's buttons. */
  colActions: "Actions",
  /** The pager's name, read by screen readers. */
  pages: "List pages",
  /** The discard confirm's title. */
  discardTitle: "Discard the draft?",
  /** The discard confirm's text before anything was published. */
  discardUnpublished: "The draft is deleted: nothing has been published yet.",
  /** The discard confirm's text; `number` is the published version's number. */
  discardBody:
    "The draft is deleted, and the scope shows published version {number} again; its changes are lost.",
  /** The toast after the draft is discarded. */
  draftDiscarded: "Draft discarded",
  /** The override column's value for an overriding entry. */
  yes: "Yes",
  /** The paths column's value for an entry on every path. */
  allPaths: "All",
  /** Beside an inherited entry's scope when it is locked. */
  lockedReadOnly: "(locked, read-only)",
  /** Beside an inherited entry's scope. */
  readOnly: "(read-only)",
  /** The origin column's badge for an entry not yet saved. */
  unsavedBadge: "Unsaved",
  /** The expiry column's value for an entry that never expires. */
  never: "Never",
  /** The button undoing an entry's removal. */
  undo: "Undo",
  /** The button removing an entry (in the unsaved changes). */
  remove: "Remove",
});

/** The CSV import dialog's messages. */
export const LISTS_IMPORT_TEXT = defineMessages("security.listsImport", {
  /** The dialog's title. */
  title: "Import entries from CSV",
  /** The dialog's description; `max` is the most rows one import takes. */
  description:
    "At most {max, number} rows. The file is checked whole: nothing is added unless every line is good.",
  /** The button closing the dialog. */
  cancel: "Cancel",
  /** The button checking the text pasted. */
  check: "Check",
  /** The button adding a checked file's entries; `count` is how many. */
  addCount: "Add {count, number} to the draft",
  /** The add button before a file is checked good. */
  add: "Add to the draft",
  /**
   * The format's description. `columns` is the header line; the words in
   * `<code>` are column values and stay as written.
   */
  hint: "Columns: <code>{columns}</code>. A kind is one of <code>ip</code>, <code>userHash</code>, <code>user</code>, <code>apiKeyHash</code>, <code>apiKey</code>, <code>country</code>, <code>asn</code>; a <code>user</code> or <code>apiKey</code> id is keyed when the draft is saved. Paths are separated by <code>;</code>.",
  /** The file field's label. */
  file: "CSV file",
  /** The text field's label. */
  paste: "Or paste the CSV",
  /** The text field's example placeholder: a header line and one row; the last cell is a reason, the rest stay as written. */
  pastePlaceholder: "kind,value,action,reason\nip,203.0.113.0/24,block,scanner",
  /** The status after a good check; `count` is how many entries the file holds. */
  ready:
    "{count, plural, one {# entry is ready to add.} other {# entries are ready to add.}}",
  /** The refusal's title; `count` is how many problems the file has. */
  refused:
    "The file was refused: {count, plural, one {# problem} other {# problems}}. Nothing was added.",
  /** One problem; `line` is its line (1 is the header), `message` what is wrong. */
  problem: "Line {line}: {message}",
  /** Under the problems listed, when there are more; `count` is how many more. */
  more: "and {count, number} more",
});

/** The CSV import's problems, each about a line of the file. */
export const LISTS_CSV_TEXT = defineMessages("security.listsCsv", {
  /** A quoted cell runs to the end of the file. */
  unclosedQuote: "A quoted cell is never closed",
  /** The file holds no line. */
  empty: "The file is empty",
  /** The header lacks required columns; `count` is how many, `names` lists them, separated by commas. */
  missingColumns:
    "{count, plural, one {Missing column: {names}} other {Missing columns: {names}}}",
  /** The header names unknown columns; `count` is how many, `names` lists them, separated by commas. */
  unknownColumns:
    "{count, plural, one {Unknown column: {names}} other {Unknown columns: {names}}}",
  /**
   * The header lacks required columns and names unknown ones. `missing`
   * and `unknown` count them; `missingNames` and `unknownNames` list them,
   * separated by commas.
   */
  missingAndUnknownColumns:
    "{missing, plural, one {Missing column: {missingNames}} other {Missing columns: {missingNames}}}; {unknown, plural, one {unknown column: {unknownNames}} other {unknown columns: {unknownNames}}}",
  /** The file has a header and no row. */
  noRows: "No rows",
  /** The file holds more rows than one import takes; `rows` is how many it holds, `max` the most taken. */
  tooManyRows:
    "{rows, plural, one {The file holds # row} other {The file holds # rows}}; one import takes at most {max, number}",
  /** A row has more cells than the header names; `cells` and `names` count them. */
  tooManyCells:
    "{cells, plural, one {# cell} other {# cells}}; the header names {names, number}",
  /** A problem with one column of a row; `column` is the column's name (as in the header), `problem` what is wrong. */
  columnProblem: "{column}: {problem}",
  /** The kind column's problem; `kinds` lists the kinds, separated by commas. */
  kindOneOf: "one of {kinds}",
  /** The override or locked column's problem. */
  trueOrFalse: "true or false",
  /** The row repeats an earlier one; `line` is the earlier row's line. */
  repeats: "Repeats line {line}",
});
