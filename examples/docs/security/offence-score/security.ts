import { createSecurity } from "@bunnery/security";

// The ladder's defaults, written out.
export const security = createSecurity({
  policy: {
    ladder: {
      steps: [
        { score: 3, action: "challenge" },
        { score: 10, action: "ban" },
      ],
      halfLife: "1h",
    },
  },
});
