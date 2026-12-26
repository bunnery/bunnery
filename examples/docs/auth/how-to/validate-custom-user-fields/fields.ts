import { authFields } from "@bunnery/auth/fields";

// The app's own user fields, declared once with rules.
export const profile = authFields({
  company: {
    type: "text",
    placeholder: "Example Org",
    minLength: 2,
    maxLength: 80,
  },
  plan: {
    type: "select",
    required: true,
    defaultValue: "free",
    options: [
      { value: "free", label: "Free" },
      { value: "team", label: "Team" },
    ],
  },
  seats: { type: "integer", placeholder: "5", min: 1, max: 500 },
  handle: {
    type: "text",
    placeholder: "ada-l",
    pattern: /^[a-z0-9-]+$/,
    patternMessage: "Use lowercase letters, digits and -.",
    unique: true,
  },
});
