import { authFields } from "@bunnery/auth/fields";

// Each rule's message names a key of the app's translations.
export const profile = authFields({
  company: {
    type: "text",
    placeholder: "Example Org",
    required: true,
    maxLength: 40,
    messages: {
      maxLength: { key: "app.fields.companyTooLong" },
      required: {
        key: "app.fields.companyNeeded",
        message: "Name your company.",
      },
    },
  },
  seats: { type: "integer", placeholder: "5", min: 1, max: 500 },
});
