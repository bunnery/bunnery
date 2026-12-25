/** A service's form's text. */
import { defineMessages } from "../../../kit/i18n";

/** A service's form's messages. */
export const SERVICE_FORM_TEXT = defineMessages("security.serviceForm", {
  /** The spinner's label while the service is read. */
  loading: "Loading the service",
  /** The error shown when the service could not be read. */
  readFailed: "The service could not be read",
  /** The toast once a new service is made. */
  created: "Service created",
  /** The toast once a service's changes are saved. */
  saved: "Service saved",
  /** The breadcrumb back to the services list. */
  breadcrumb: "Services",
  /** A new service's title. */
  newTitle: "New service",
  /** A service's title; `name` is its name. */
  title: "Service {name}",
  /** The link to the service's policy. */
  itsPolicy: "Its policy",
  /** The notice when a new service's id is taken. */
  idTaken: "A service with this id exists already.",
  /** The notice when someone else saved the service since it was read. */
  changedSince:
    "Someone changed this service since you read it: your changes were not saved.",
  /** The button that reads the service again after a conflict. */
  reload: "Reload",
  /** The error banner's title when saving failed. */
  saveFailed: "The service was not saved",
  /** The form's card title. */
  card: "The service",
  /** The id field's label (a new service's only). */
  id: "Id",
  /** The id field's hint. */
  idHint: "Letters, digits, _, . and -; made up from the name when empty.",
  /** The id field's example. */
  idPlaceholder: "e.g. checkout-api",
  /** The name field's label. */
  name: "Name",
  /** The name field's example. */
  namePlaceholder: "e.g. Checkout API",
  /** The groups fieldset's legend. */
  groups: "Groups",
  /** The spinner's label while the groups are read. */
  groupsLoading: "Loading the groups",
  /** The error shown when the groups could not be read. */
  groupsReadFailed: "The groups could not be read",
  /** Shown in place of the groups' checkboxes when there is no group. */
  noGroup:
    "No group yet. Make one on the Groups screen to give several services a shared policy layer.",
  /** A group's checkbox label; `name` is its name, `id` its id. */
  group: "{name} ({id})",
  /** The environment field's label. */
  environment: "Environment",
  /** The environment field's example. */
  environmentPlaceholder: "e.g. production",
  /** The hosts field's label. */
  hosts: "Hosts",
  /** The hosts field's hint. */
  hostsHint: "One per line.",
  /** The hosts field's example: two host names, one per line. */
  hostsPlaceholder: "checkout.example.com\napi.checkout.example.com",
  /** The topology field's label. */
  topology: "Topology",
  /** The topology field's hint: what each of its values (a, b, c) means. */
  topologyHint:
    "a: one process; b: several processes sharing one store; c: several hosts, each with an agent.",
  /** The labels field's label. */
  labels: "Labels",
  /** The labels field's hint. */
  labelsHint: "A JSON object of strings.",
  /** The labels field's error when it is not a JSON object. */
  labelsInvalid: "must be a JSON object",
  /** The labels field's example: a JSON object (the quotes keep its braces literal). */
  labelsPlaceholder: '\'{\' "team": "payments", "tier": "1" \'}\'',
  /** The checkbox that makes publishing the service's policy ask for a step-up. */
  requireStepUp: "Publishing asks for a step-up",
  /** The submit button while it saves. */
  saving: "Saving…",
  /** The submit button of a new service. */
  create: "Create",
  /** The submit button of an existing service. */
  save: "Save",
  /** The button that asks to delete the service. */
  delete: "Delete…",
  /** The delete confirmation's title; `name` is the service's name. */
  deleteTitle: "Delete service {name}?",
  /** The delete confirmation's explanation. */
  deleteDescription:
    "Its policy, versions and agents stop applying; its record is gone.",
  /** The delete confirmation's button. */
  deleteConfirm: "Delete",
  /** The delete confirmation's button while it deletes. */
  deleting: "Deleting…",
  /** The label of the field where the service's id is typed to confirm; `id` is the id, inside `<code>`. */
  deleteType: "Type <code>{id}</code> to delete it",
  /** The toast once the service is deleted. */
  deleted: "Service deleted",
});
