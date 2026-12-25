/** The geography panel's messages. */
import { defineMessages } from "../../../kit/i18n";

/** Geography and ASN. */
export const GEOGRAPHY_TEXT = defineMessages("security.analyticsGeography", {
  /** The panel's title. */
  title: "Geography and ASN",
  /** The spinner's label while it loads. */
  loading: "Loading geography and ASN",
  /** A country or autonomous system the IP database did not name. */
  unknown: "(unknown)",
  /** The requests column. */
  requestsColumn: "Requests",
  /** The blocked column. */
  blockedColumn: "Blocked",
  /** The countries table's accessible name. */
  byCountry: "Requests by country",
  /** The countries table's first column. */
  countryColumn: "Country",
  /** The autonomous systems table's accessible name. */
  byAsn: "Requests by autonomous system",
  /** The autonomous systems table's first column. */
  asnColumn: "ASN",
  /** The note under the tables, on where the attribution comes from. */
  note: "Countries and autonomous systems are as each enforcement point's IP database attributed them; see that database's licence for its attribution.",
});
