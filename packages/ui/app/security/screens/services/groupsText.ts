/** The groups screen's text: the tree, a group's dialog and its deletion. */
import { defineMessages } from "../../../kit/i18n";

/** The groups screen's messages. */
export const SERVICE_GROUPS_TEXT = defineMessages("security.serviceGroups", {
  /** The toast once a new group is made. */
  created: "Group created",
  /** The toast once a group's changes are saved. */
  saved: "Group saved",
  /** A new group's dialog title. */
  newTitle: "New group",
  /** A group's dialog title; `name` is its name. */
  editTitle: "Edit group {name}",
  /** The dialog's button that closes it unsaved. */
  cancel: "Cancel",
  /** The dialog's save button while it saves. */
  saving: "Saving…",
  /** The dialog's save button of a new group. */
  create: "Create",
  /** The dialog's save button of an existing group. */
  save: "Save",
  /** The notice when a new group's id is taken. */
  idTaken: "A group with this id exists already.",
  /** The notice when someone else saved the group since it was read. */
  changedSince:
    "Someone changed this group since you read it: close and reload it.",
  /** The button that reads the groups again after a conflict. */
  reload: "Reload",
  /** The error banner's title when saving failed. */
  saveFailed: "The group was not saved",
  /** The id field's label (a new group's only). */
  id: "Id",
  /** The id field's hint. */
  idHint: "Letters, digits, _, . and -; made up from the name when empty.",
  /** The id field's example. */
  idPlaceholder: "e.g. payments",
  /** The name field's label. */
  name: "Name",
  /** The name field's example. */
  namePlaceholder: "e.g. Payments",
  /** The parent field's label. */
  parent: "Parent",
  /** The parent field's hint. */
  parentHint: "The group it nests under: its policy inherits that group's.",
  /** The parent picker's empty first option. */
  parentPlaceholder: "Choose a parent group",
  /** The parent picker's option for no parent. */
  parentNone: "(none: under global)",
  /** A group in the parent picker; `name` is its name, `id` its id. */
  parentOption: "{name} ({id})",
  /** The labels field's label. */
  labels: "Labels",
  /** The labels field's hint. */
  labelsHint: "A JSON object of strings.",
  /** The labels field's error when it is not a JSON object. */
  labelsInvalid: "must be a JSON object",
  /** The labels field's example: a JSON object (the quotes keep its braces literal). */
  labelsPlaceholder: "'{' \"owner\": \"payments-team\" '}'",
  /** A group's button that opens its dialog. */
  edit: "Edit",
  /** A group's button that asks to delete it. */
  delete: "Delete",
  /** A group with no member service. */
  noService: "no service",
  /** The link from a group to its policy. */
  policy: "Policy",
  /** The spinner's label while the groups are read. */
  loading: "Loading the groups",
  /** The error shown when the groups could not be read. */
  readFailed: "The groups could not be read",
  /** The screen's title. */
  title: "Groups",
  /** The button that opens a new group's dialog. */
  newGroup: "New group",
  /** The notice when a group was changed by someone else before it could be deleted. */
  deleteConflict:
    "Someone changed that group since you read it: it was not deleted.",
  /** The empty tree's title. */
  emptyTitle: "No group yet.",
  /** The empty tree's explanation. */
  emptyDescription:
    "A group gives several services one policy layer between global and each service.",
  /** The delete confirmation's title; `name` is the group's name. */
  deleteTitle: "Delete group {name}?",
  /** The delete confirmation's explanation. */
  deleteDescription:
    "Its policy and versions go with it. A group that still holds services or groups is refused.",
  /** The delete confirmation's button. */
  deleteConfirm: "Delete",
  /** The delete confirmation's button while it deletes. */
  deleting: "Deleting…",
  /** The toast once the group is deleted. */
  deleted: "Group deleted",
});
